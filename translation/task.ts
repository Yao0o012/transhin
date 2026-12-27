import { isLoopback } from '../models/profile';
import { literalDigest } from '../cache/key';
import { defaultBatchLimits, type BatchLimits } from './batch';
import { maxAutomaticRetries } from '../models/failure';
import { request, retryDeadline, wait } from './client';
import { updateLinks } from './formats';
import { groupKey, readingBatch, readingGroup } from './context';
import { restoreCode } from './code';
import { inputKey, isCurrent, prepareLayout, render, type ReadingUnit } from './document';
import { positionOf, samePosition, watchReading } from './stability';
import { readingRanges } from './viewport';
import { PageOutputs } from './outputs';
import { showFailure } from './failure';
import type { DispatchVerification, InterfaceLanguage, PageSelection, Paragraph, TaskProgress } from './protocol';

type Work = {
  retries: number;
  retryAt?: number;
  retrySlot?: { request: number; offset: number; key: string; index: number };
  cacheSlot?: { key: string; index: number };
  localMiss?: TaskProgress['limit'];
  accepted?: boolean;
  queried?: boolean;
  filtered?: boolean;
  translation?: Paragraph;
  failed?: boolean;
  manual?: boolean;
};
type Flight = {
  claimed: Set<Work>;
  waitingForSettlement?: boolean;
  unconfirmed?: { controller: AbortController; inputs: Work[] };
  join?: () => void;
  joinGroup?: (key: string, members: Work[]) => boolean;
};
type DispatchLimits = BatchLimits & { concurrency: { local: number; cloud: number } };

type Version = {
  work: Work;
  position: ReturnType<typeof positionOf>;
  returning: boolean;
  counted?: true;
  output?: HTMLElement;
  failed?: boolean;
  repairs: number;
  linkUpdates: number;
};
const maxRepairs = 3;

// Count each accepted source slot once, even if it served several copies.
function displayedIds(
  paragraphs: readonly Paragraph[], pending: readonly Work[], settled: ReadonlyMap<Work, Work>, displayed: ReadonlySet<Work>,
) {
  return paragraphs.flatMap(({ id }, index) => {
    const work = settled.get(pending[index]!);
    return work && displayed.has(work) ? [id] : [];
  });
}

function reusableResults(members: readonly Work[], settled: ReadonlyMap<Work, Work>, retries: number) {
  const outcomes = new Map<number, Work>();
  members.forEach((work, index) => {
    const result = settled.get(work);
    if (result?.accepted) outcomes.set(index, result);
    // Nobody could receive this slot on the last attempt. Share only the
    // exhausted budget, never the discarded translation.
    else if (work.failed) outcomes.set(index, { retries, failed: true });
  });
  return outcomes;
}

export class ReadingTask {
  private controller = new AbortController();
  private resetLayout?: () => void;
  private rescan?: () => void;
  private generated = new PageOutputs();
  private active = new Map<ReadingUnit, Version>();
  private results = new Map<string, Map<number, Work>>();
  private quotaMisses = new WeakMap<Work, { key: string; index: number }>();
  private backoffs = new Map<string, Pick<Work, 'retries' | 'retryAt' | 'retrySlot' | 'queried'>[]>();
  private retired = new Map<string, Version[]>();
  private queue: ReadingUnit[] = [];
  private flights = new Set<Flight>();
  private inactive = false;
  private scrollY = window.scrollY;
  private direction: 'up' | 'down' = 'down';
  private requestNumber = 0;
  private running = false;
  private total = 0;
  private stabilizing = false;
  private skipped = 0;
  private paused = false;
  private limit?: TaskProgress['limit'];
  private activation = 0;
  private failed = 0;
  private issue?: TaskProgress['issue'];

  constructor(
    private language: InterfaceLanguage,
    readonly selection: PageSelection,
    private publish: () => void,
    private articleId: number,
  ) {}

  get progress(): TaskProgress {
    const now = Date.now();
    const completed = this.generated.completed;
    const pending = this.total - completed - this.failed - this.skipped;
    return {
      phase: this.controller.signal.aborted ? 'cancelled'
        : this.paused || this.limit ? 'paused' : 'running',
      limit: this.limit,
      stabilizing: this.stabilizing,
      waiting: this.queue.some(unit => (this.active.get(unit)?.work.retryAt ?? 0) > now),
      waitingForSettlement: [...this.flights].some(flight => flight.waitingForSettlement),
      issue: this.issue,
      total: this.total,
      completed,
      failed: this.failed,
      skipped: this.skipped,
      pending,
    };
  }

  // Return control to the reader before even the initial text has settled.
  async run() {
    if (this.controller.signal.aborted) return false;
    this.resetLayout = prepareLayout();
    window.addEventListener('scroll', () => {
      const current = window.scrollY;
      if (this.scrollY !== current) this.direction = current < this.scrollY ? 'up' : 'down';
      this.scrollY = current;
    }, { signal: this.controller.signal, passive: true });
    this.rescan = watchReading(document, this.selection.target, this.controller.signal, (units, stabilizing, expired) => {
      this.stabilizing = stabilizing;
      for (const unit of expired) this.expire(unit);
      if (expired.length) this.queue = this.queue.filter(unit => this.active.has(unit));
      for (const unit of units) this.admit(unit);
      if (units.length) for (const flight of this.flights) flight.join?.();
      this.publish();
      if (units.length) void this.drain();
    }, changes => this.generated.inspect(changes) ? () => this.repairAnchors() : undefined, unit => {
      // Only the local target changed. Keep the same work and repair budget.
      const version = this.active.get(unit);
      // A redrawn paragraph also has new source links. Replacing its missing
      // output belongs to the bounded anchor repair below.
      if (!version?.output || unit.end.nextSibling !== version.output || !version.work.translation?.formats) return;
      // An observer can react even in a later event loop turn. The budget
      // belongs to this position and version, not the current DOM node.
      if (version.linkUpdates > maxRepairs) return;
      if (unit.links?.size) version.linkUpdates++;
      const links = version.linkUpdates > maxRepairs ? undefined : unit.links;
      if (updateLinks(version.output, links) || version.repairs >= maxRepairs) {
        this.generated.rememberChildren(version.output);
        return;
      }
      version.repairs++;
      this.generated.remove(version.output, true);
      this.display(unit, version.work.translation);
    });
    this.publish();
    return true;
  }

  setPaused(paused: boolean) {
    // Resume reselects from the live document. An unfinished local-only
    // lookup from the old quota pause must not hold up that selection.
    if (paused || this.limit) for (const flight of this.flights) flight.unconfirmed?.controller.abort();
    // CSS rules may change without notifying the mutation observer.
    if (!paused) {
      this.rescan?.();
      this.limit = undefined;
      this.quotaMisses = new WeakMap();
    }
    this.paused = paused;
    this.publish();
    if (!paused) void this.drain();
  }

  activate() {
    this.inactive = false;
    this.activation++;
    this.rescan?.();
    void this.drain();
  }

  private get canProcess() {
    return !this.controller.signal.aborted && !this.paused && !this.inactive && !document.hidden
      && !(this.limit && 'storage' in this.limit);
  }

  private priorityOrder(current?: Flight) {
    // A list item or section may contain other independent passages.
    const range = document.createRange();
    const positions = this.queue.map(({ start, end, node }) => {
      if (start.parentNode !== node || end.parentNode !== node) return node.getBoundingClientRect();
      range.setStartBefore(start);
      range.setEndAfter(end);
      return range.getBoundingClientRect();
    });
    const ranges = readingRanges(positions, {
      height: innerHeight, width: innerWidth, direction: this.direction,
    }, (a, b) => !!(this.queue[a]!.end.compareDocumentPosition(this.queue[b]!.end)
      & Node.DOCUMENT_POSITION_FOLLOWING));
    const others = [...this.flights].filter(flight => flight !== current);
    const now = Date.now();
    return ranges.map(range => range.filter(index => {
      const work = this.active.get(this.queue[index]!)!.work;
      if (this.limit && (work.manual || work.localMiss === this.limit)) return false;
      return (work.retryAt ?? 0) <= now && !others.some(flight => flight.claimed.has(work));
    })).filter(range => range.length);
  }

  // Sleeping work owns neither a flight nor a slot. New text and other
  // batches can still trigger a drain before this deadline.
  private async wakeAt(deadline: number) {
    const { signal } = this.controller;
    this.publish();
    while (!signal.aborted && deadline > Date.now()) await wait(deadline - Date.now(), signal);
    if (signal.aborted) return;
    this.publish();
    void this.drain();
  }

  private async drain() {
    if (this.running || !this.canProcess) return;
    this.running = true;
    try {
      while (this.queue.length && this.canProcess) {
        // A settings edit affects the next selection, including in an active task.
        const limits = await chrome.runtime.sendMessage<unknown, DispatchLimits | null>({ type: 'batch.limits' })
          .catch(() => null) ?? { batchParagraphs: 1, batchCodePoints: 1, concurrency: { local: 1, cloud: 1 } };
        if (!this.canProcess || !this.queue.length) break;
        const kind = isLoopback(new URL(this.selection.model.baseUrl)) ? 'local' : 'cloud';
        if (!this.limit && this.flights.size >= limits.concurrency[kind]) break;
        const ranges = this.priorityOrder();
        if (!ranges.length) break;

        // Select in priority order. Once the document confirms a batch, its
        // connection stays live while the next batch seeks a shared slot.
        await this.startBatch(limits, ranges);
      }
    } finally {
      this.running = false;
    }
  }

  private startBatch(limits: BatchLimits, ranges: number[][]) {
    const ready = Promise.withResolvers<void>();
    const flight: Flight = { claimed: new Set() };
    this.flights.add(flight);
    void this.processBatch(limits, ranges, flight, ready.resolve).finally(() => {
      this.flights.delete(flight);
      ready.resolve();
      void this.drain();
    });
    return ready.promise;
  }

  // Keep retry boundaries and context rules identical for the initial
  // selection and every recheck, even when the live queue has changed.
  private planBatch(unit: ReadingUnit, order: number[], limits: BatchLimits, maxGroups?: number) {
    const { retrySlot } = this.active.get(unit)!.work;
    const available = (item: ReadingUnit) => {
      const { work, returning } = this.active.get(item)!;
      return !work.manual && (work.retrySlot ? work.retrySlot.request === retrySlot?.request : !returning);
    };
    // A fresh copy can join the whole request. Never extend a retry
    // with fresh text or wrap from one copy into the next.
    const adjacent = (before: ReadingUnit, after: ReadingUnit) => {
      const left = this.active.get(before)!.work.retrySlot;
      const right = this.active.get(after)!.work.retrySlot;
      return left ? left.offset + 1 === right?.offset : !right;
    };
    const shareContext = (before: ReadingUnit, after: ReadingUnit) => {
      const left = this.active.get(before)!.work.cacheSlot;
      const right = this.active.get(after)!.work.cacheSlot;
      return adjacent(before, after) && (left ? left.key === right?.key && left.index + 1 === right.index : !right);
    };
    const select = (indices: number[]) =>
      readingBatch(this.queue, indices, available, adjacent, limits, shareContext, maxGroups);
    const groups = select(order);
    // Context and position in that context determine reuse. Other groups
    // sharing the same network request never contribute to this key.
    const batch = groups.flat();
    const pending = batch.map(item => this.active.get(item)!.work);
    const byContext = new Map(groups.map(group =>
      [groupKey(group), group.map(item => this.active.get(item)!.work)]));
    function matches(indices?: number[]) {
      if (!indices?.length) return false;
      const current = select(indices);
      return current.length === groups.length && current.every((items, i) =>
        byContext.has(groupKey(items)) && items.length === groups[i]!.length
        && items.every((item, j) => item === groups[i]![j]));
    }
    return { unit, groups, batch, pending, byContext, available, shareContext, matches };
  }

  private claimCopies(
    plan: ReturnType<ReadingTask['planBatch']>, flight: Flight, ranges: number[][], limits: BatchLimits,
  ) {
    const { unit, groups, pending, byContext, available, shareContext } = plan;
    // Bind equivalent queued groups before rendering can change their
    // viewport priority. Each position keeps its own version and anchors.
    const recipients = new Map<Work, Work>();
    if (available(unit)) {
      const joinGroup = (key: string, members: Work[]) => {
        const source = byContext.get(key);
        if (!source) return false;
        members.forEach((work, index) => {
          flight.claimed.add(work);
          recipients.set(work, source[index]!);
        });
        return true;
      };
      flight.joinGroup = joinGroup;
      const join = (order: number[]) => {
        const waiting = order.filter(index => {
          const { work, returning } = this.active.get(this.queue[index]!)!;
          if (pending.includes(work) || recipients.has(work)) return false;
          // The original position can return after a copy started the
          // next attempt. Its known slot is enough, even if only one
          // paragraph became readable again.
          const slot = work.retrySlot;
          const sender = returning && !work.manual && slot && byContext.get(slot.key)?.[slot.index];
          if (!sender) return true;
          flight.claimed.add(work);
          recipients.set(work, sender);
          return false;
        });
        if (!waiting.some(index => groups.some(items => this.queue[index]!.text === items[0]!.text))) return;
        for (let i = 0; i < waiting.length;) {
          // readingGroup checks its neighbours. As at dispatch, its
          // first candidate needs an independent readability check.
          if (!isCurrent(this.queue[waiting[i]!]!)) {
            i++;
            continue;
          }
          const copy = readingGroup(this.queue, waiting.slice(i, i + 3), available, shareContext, limits);
          i += copy.length;
          if (available(copy[0]!)) joinGroup(groupKey(copy), copy.map(item => this.active.get(item)!.work));
        }
      };
      ranges.forEach(join);
      flight.join = () => this.priorityOrder().forEach(join);
    }
    return recipients;
  }

  private async processBatch(
    limits: BatchLimits, ranges: number[][], flight: Flight, confirmed: () => void, maxGroups?: number,
  ): Promise<void> {
    const { signal } = this.controller;
    const activation = this.activation;
    const pause = this.limit;
    const order = ranges[0]!;
    // Keep every position in the queue until the shared request settles.
    // Its original sender can disappear while another position joins it.
    const index = order[0]!;
    const unit = this.queue[index]!;
    if (!isCurrent(unit)) {
      this.queue.splice(index, 1);
      this.expire(unit);
      this.rescan?.();
      this.publish();
      return;
    }
    const plan = this.planBatch(unit, order, limits, maxGroups);
    const { groups, batch, pending, byContext } = plan;
    for (const work of pending) flight.claimed.add(work);
    const reusable = new Map<Work, Work>();
    let inheritedRetry = false;
    for (const [key, members] of byContext) {
      if (members[0]!.manual) continue;
      // Reflow can bring a queued group into the same priority range
      // without admitting any new units. Check the actual selection too.
      for (const other of this.flights) {
        if (other.joinGroup?.(key, members)) return;
      }
      // A new copy may become stable while every earlier recipient is
      // sleeping or gone. Re-select it with the shared budget and offsets.
      const backoff = this.backoffs.get(key);
      if (backoff) members.forEach((work, i) => {
        if (work.retries >= backoff[i]!.retries) return;
        Object.assign(work, backoff[i]);
        inheritedRetry = true;
      });
      const cached = this.results.get(key);
      if (cached) members.forEach((work, index) => {
        const result = cached.get(index);
        if (result) reusable.set(work, result);
        else work.cacheSlot = { key, index };
      });
    }
    if (reusable.size) {
      // Re-select any unconfirmed positions around the new gaps.
      this.reportReuse(this.finish(reusable).count);
      return;
    }
    if (inheritedRetry) {
      this.publish();
      return;
    }
    const recipients = this.claimCopies(plan, flight, ranges, limits);
    // A retry can reuse the same reading unit. Never accept its earlier response ID.
    const requestNumber = ++this.requestNumber;
    const paragraphs = groups.flatMap((items, index) => items.map(({ text, formats, breaks, code }) => ({
      // Fixed width keeps the estimate stable on resume. getRandomValues also works on HTTP.
      id: Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(16).padStart(8, '0')).join(''),
      text, formats, breaks, literalDigest: literalDigest(code), group: groups.length > 1 ? index + 1 : undefined,
    })));
    const { retries } = pending[0]!;
    const verify = () => {
      if (!this.canProcess || this.limit !== pause || !batch.every((item, i) =>
        this.active.get(item)?.work === pending[i] && isCurrent(item))) return false;
      // An explicit retry never borrows neighbours or competes with the viewport.
      if (pending[0]!.manual) return true;
      // The queue and DOM boundaries may have changed during permission checks.
      return plan.matches(this.priorityOrder(flight)[0]);
    };
    const beforeSend = ({ limits: latest, provisional }: DispatchVerification) => {
      // A limits edit can also change the grouping of equivalent copies.
      if (latest && (latest.batchParagraphs !== limits.batchParagraphs
        || latest.batchCodePoints !== limits.batchCodePoints)) return false;
      if (!verify()) return false;
      if (!provisional && !pause) {
        flight.unconfirmed = undefined;
        confirmed();
      }
      return true;
    };
    const missedGroups = [...byContext].flatMap(([key, members], i) =>
      members.every((work, index) => {
        const miss = this.quotaMisses.get(work);
        return (work.cacheSlot?.key === key && work.cacheSlot.index === index)
          || (miss?.key === key && miss.index === index);
      }) ? [i + 1] : []);
    // Pause can withdraw a slot or reservation until the final document
    // confirmation. Sent batches still belong to the task until they settle.
    flight.unconfirmed = { controller: new AbortController(), inputs: pending };
    const requestSignal = AbortSignal.any([signal, flight.unconfirmed.controller.signal]);
    const reply = await request({
      ...this.selection, paragraphs, missedGroups, manual: pending[0]!.manual, localOnly: !!pause,
    }, requestSignal, beforeSend, retries, waiting => {
      flight.waitingForSettlement = waiting;
      this.publish();
    }, new Map(paragraphs.map(({ id }, i) => [id, pending[i]!])));
    for (const [recipient, sender] of recipients) {
      if (sender.queried) recipient.queried = true;
    }
    if (requestSignal.aborted || (pause && pause !== this.limit)) return;
    if ('localMiss' in reply) {
      // Move past misses for this pause only. Their queue positions,
      // context and retry budgets remain available when the reader resumes.
      for (const work of flight.claimed) work.localMiss = pause;
      return;
    }
    if ('withdrawn' in reply) {
      this.rescan?.();
      return;
    }
    if ('inactive' in reply) {
      // Don't miss a reactivation that crossed the inactive reply in transit.
      if (activation === this.activation) this.inactive = true;
      return;
    }
    if ('waitUntil' in reply) {
      for (const work of flight.claimed) work.retryAt = reply.waitUntil;
      void this.wakeAt(reply.waitUntil);
      return;
    }
    if ('limit' in reply) {
      if (!verify()) {
        this.rescan?.();
        return;
      }
      if (groups.length > 1 && !('storage' in reply.limit)) {
        // Retry the priority prefix on a fresh connection. Keep the real
        // batch settings for both dispatch checks and all context groups.
        // Both the prefix and the tail have already missed in these
        // exact contexts. A later explicit resume can check again.
        for (const [key, members] of byContext) {
          members.forEach((work, index) => this.quotaMisses.set(work, { key, index }));
        }
        flight.claimed.clear();
        flight.join = flight.joinGroup = undefined;
        return this.processBatch(limits, this.priorityOrder(), flight, confirmed, groups.length - 1);
      }
      this.limit = reply.limit;
      for (const work of flight.claimed) work.localMiss = this.limit;
      this.publish();
      return;
    }
    const affected = new Set([...pending, ...recipients.keys()]);
    const deadline = retryDeadline(reply, retries);
    if (deadline && retries < maxAutomaticRetries) {
      this.scheduleRetry(plan, { recipients, affected, retries, requestNumber, deadline });
      return;
    }
    const error = 'error' in reply ? reply.error : undefined;
    if (error === 'rules') return this.stop(error);
    if (error === 'auth' || error === 'quota' || error === 'permission' || error === 'changed') {
      this.issue = { code: error, model: this.selection.model };
      if (error !== 'changed') {
        this.rescan?.();
        this.failed += this.queue.filter(item => affected.has(this.active.get(item)!.work)).length;
      }
      this.cancel();
      return;
    }
    const localIds = 'translations' in reply && reply.localIds;
    const cacheHit = 'translations' in reply && reply.cacheHit;
    if (cacheHit) {
      for (const [key, members] of byContext) {
        members.forEach((work, index) => { work.cacheSlot = { key, index }; });
      }
      for (const [recipient, sender] of recipients) recipient.cacheSlot = sender.cacheSlot;
    }
    const settled = new Map<Work, Work>();
    batch.forEach((sender, i) => {
      const { id } = paragraphs[i]!;
      const match = 'translations' in reply && reply.translations.find(item => item.id === id);
      // Missing cache slots are still queued. Re-evaluate only the
      // remaining continuous passages around the delivered results.
      if ((localIds && !localIds.includes(id)) || (cacheHit && !match)) return;
      // Retired positions still reference their pending work. Commit a
      // result only to positions that survive the write-back check.
      const work = { ...pending[i]! };
      settled.set(pending[i]!, work);
      const restored = match ? restoreCode(match.text, sender.code) : undefined;
      if (match && restored !== undefined) {
        if (localIds && restored === restoreCode(sender.text, sender.code)) work.filtered = true;
        else work.translation = match;
      } else work.failed = true;
    });
    for (const [recipient, sender] of recipients) {
      const result = settled.get(sender);
      if (result) settled.set(recipient, result);
    }
    const { displayed, count } = this.finish(settled, localIds || cacheHit ? undefined : retries);
    reply.acknowledge?.(displayedIds(paragraphs, pending, settled, displayed), count);
    if (!localIds && !pending[0]!.manual) {
      for (const [key, members] of byContext) {
        const outcomes = reusableResults(members, settled, retries);
        this.backoffs.delete(key);
        if (outcomes.size) this.results.set(key, outcomes);
      }
    }
  }

  // A split gets its own next retry group, including its copies.
  private scheduleRetry({ pending, byContext }: ReturnType<ReadingTask['planBatch']>, {
    recipients, affected, retries, requestNumber, deadline,
  }: {
    recipients: ReadonlyMap<Work, Work>;
    affected: ReadonlySet<Work>;
    retries: number;
    requestNumber: number;
    deadline: number;
  }) {
    // The request offset preserves adjacency after a split. Reuse
    // on return is scoped to the original group and index.
    const slots = [...byContext].flatMap(([key, members]) => members.map((_, index) => ({ key, index })));
    for (const work of affected) {
      work.retries = retries + 1;
      work.retryAt = deadline;
      const offset = pending.indexOf(recipients.get(work) ?? work);
      work.retrySlot = { request: requestNumber, offset, ...slots[offset]! };
    }
    if (!pending[0]!.manual) {
      for (const [key, members] of byContext) {
        this.backoffs.set(key, members.map(({ retries, retryAt, retrySlot, queried }) => ({ retries, retryAt, retrySlot, queried })));
      }
    }
    void this.wakeAt(deadline);
  }

  private admit(unit: ReadingUnit) {
    if (!isCurrent(unit)) return;
    const retired = this.retired.get(inputKey(unit)) ?? [];
    const index = retired.findIndex(version => samePosition(version.position, unit));
    const previous = index < 0 ? undefined : retired.splice(index, 1)[0]!;
    // A copy may have finished the exact group while this position was
    // hidden. Its outcome belongs only to the corresponding original slot.
    const slot = previous?.work.retrySlot;
    let work: Work = previous?.work ?? { retries: 0 };
    if (slot && !work.manual && !work.failed && !work.translation) {
      const settled = this.results.get(slot.key)?.get(slot.index);
      const backoff = this.backoffs.get(slot.key)?.[slot.index];
      if (settled) work = settled;
      else if (backoff && backoff.retries > work.retries) Object.assign(work, backoff);
    }
    if (previous) this.skipped--;
    else this.total++;
    const version = { repairs: 0, linkUpdates: 0, ...previous, work, returning: !!previous, position: positionOf(unit) };
    this.active.set(unit, version);
    // Clearing a paragraph and then refilling it replaces the anchor even
    // when its element survives. Hiding an unchanged paragraph does not.
    if (previous && (previous.position.path[0]!.ref.deref() !== unit.node
      || previous.position.end.deref() !== unit.end) && (previous.failed || work.translation)) {
      if (version.repairs >= maxRepairs) {
        if (previous.failed) this.failed++;
        else this.showRetry(unit);
        return;
      }
      version.repairs++;
    }
    if (work.failed || previous?.failed) this.showRetry(unit);
    else if (work.translation) this.display(unit, work.translation);
    else this.queue.push(unit);
  }

  private expire(unit: ReadingUnit) {
    const version = this.active.get(unit);
    if (!version) return;
    // Losing a copy does not invalidate the original batch. Losing a
    // source before confirmation requires reselecting its neighbours now.
    for (const { unconfirmed } of this.flights) {
      if (unconfirmed?.inputs.includes(version.work)) unconfirmed.controller.abort();
    }
    this.active.delete(unit);
    const key = inputKey(unit);
    const retired = this.retired.get(key) ?? [];
    version.position.siblings = unit.siblings;
    retired.push(version);
    this.retired.set(key, retired);
    this.skipped++;
    if (version.output) {
      this.generated.remove(version.output);
      version.output = undefined;
    }
    if (version.failed) this.failed--;
    this.generated.removeHint(unit);
  }

  private finish(settled: ReadonlyMap<Work, Work>, retries?: number) {
    const remaining: ReadingUnit[] = [];
    const accepted = new Set<Work>();
    const displayed = new Set<Work>();
    let count = 0;
    let missedChange = false;
    for (const unit of this.queue) {
      const version = this.active.get(unit)!;
      const work = settled.get(version.work);
      if (!work) {
        remaining.push(unit);
        continue;
      }
      this.generated.removeHint(unit);
      if (!isCurrent(unit)) {
        this.expire(unit);
        missedChange = true;
      } else if (work.filtered) {
        this.active.delete(unit);
        this.total--;
      } else {
        accepted.add(work);
        work.accepted = true;
        version.work = work;
        if (work.translation) {
          this.display(unit, work.translation, () => count++);
          if (version.output) displayed.add(work);
        } else this.showRetry(unit);
      }
    }
    // A hidden position can reuse its group slot on return only when
    // another live recipient actually accepted the same verified result.
    for (const [pending, work] of settled) {
      if (accepted.has(work)) Object.assign(pending, work);
      else if (retries !== undefined) {
        // A hidden position cannot use a stale response, but its request
        // still counts. Only a manual retry can restart an exhausted budget.
        if (retries < maxAutomaticRetries) pending.retries = retries + 1;
        else pending.failed = true;
      }
    }
    this.queue = remaining;
    // A silent change must also retire the stability candidate. Otherwise
    // revealing the same text later would leave it marked as admitted.
    if (missedChange) this.rescan?.();
    this.publish();
    return { displayed, count };
  }

  stop(code: 'auth' | 'quota' | 'permission' | 'changed' | 'rules') {
    if (this.controller.signal.aborted) return;
    this.issue = { code, model: this.selection.model };
    this.cancel();
  }

  // A later copy has no live request port. Send just the number of new
  // positions. A redraw of an already displayed version is never a new read.
  private reportReuse(paragraphs: number) {
    if (!paragraphs) return;
    void chrome.runtime.sendMessage({ type: 'usage.reused', articleId: this.articleId, paragraphs }).catch(() => {});
  }

  private display(unit: ReadingUnit, translation: Paragraph, receive = () => this.reportReuse(1)) {
    const version = this.active.get(unit)!;
    const source = version.linkUpdates > maxRepairs ? { ...unit, links: undefined } : unit;
    const output = render(source, translation.text, translation.formats);
    if (!output) return this.showRetry(unit);
    version.output = output;
    this.track(output);
    if (!version.counted) {
      version.counted = true;
      receive();
    }
  }

  private track(output: HTMLElement, retryFor?: ReadingUnit) {
    this.generated.track(output, retryFor);
    // Scroll anchoring after our DOM write is not a change in reading direction.
    this.scrollY = window.scrollY;
  }

  private repairAnchors() {
    for (const [unit, version] of this.active) {
      if (version.position.end.deref() !== unit.end || version.position.path[0]!.ref.deref() !== unit.node) {
        version.position = positionOf(unit);
      }
      const output = version.output ?? this.generated.hintFor(unit);
      if (!output) continue;
      const overwritten = version.output && this.generated.overwritten(output);
      if ((!overwritten && unit.end.nextSibling === output) || !isCurrent(unit)) continue;
      if (version.output) {
        this.generated.remove(output, true);
        version.output = undefined;
        if (version.repairs < maxRepairs) {
          version.repairs++;
          this.display(unit, version.work.translation!);
        } else {
          this.showRetry(unit);
          this.publish();
        }
      } else if (version.repairs < maxRepairs) {
        version.repairs++;
        unit.end.after(output);
        this.scrollY = window.scrollY;
      }
    }
  }

  private showRetry(unit: ReadingUnit) {
    const version = this.active.get(unit)!;
    version.failed = true;
    this.failed++;
    const hint = showFailure(unit, this.language, () => {
      if (this.controller.signal.aborted || !this.active.has(unit) || !isCurrent(unit)) return;
      this.generated.rememberChildren(hint);
      version.failed = false;
      this.failed--;
      if (version.work.translation) {
        this.generated.removeHint(unit);
        this.display(unit, version.work.translation);
      } else {
        version.work = { retries: 0, manual: true };
        this.queue.unshift(unit);
        // Join the shared queue as a user action even when this page has
        // filled its prefetch slots. The background still enforces the cap.
        if (this.canProcess && !this.limit) void this.startBatch(defaultBatchLimits, [[0]]);
      }
      this.publish();
      void this.drain();
    });
    this.track(hint, unit);
  }

  private release() {
    this.controller.abort();
    this.rescan = undefined;
    this.stabilizing = false;
    this.queue.length = 0;
    this.flights.clear();
    this.active.clear();
    this.results.clear();
    this.backoffs.clear();
    this.retired.clear();
    this.generated.clearHints();
  }

  cancel() {
    if (this.controller.signal.aborted) return;
    this.release();
    this.generated.rememberSiteNodes();
    this.publish();
  }

  restore() {
    this.release();
    this.generated.restore();
    this.resetLayout?.();
  }
}
