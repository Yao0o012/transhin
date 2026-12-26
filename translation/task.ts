import { request, retryDeadline, wait } from './client';
import { restoreCode } from './code';
import { isCurrent, prepareLayout, render, type ReadingUnit } from './document';
import { positionOf, samePosition, watchReading } from './stability';
import { nextReadingIndex } from './viewport';
import { showFailure } from './failure';
import type { InterfaceLanguage, Selection, TaskProgress, TranslationReply } from './protocol';

type Work = { retries: number; translation?: string; failed?: boolean; retired: Version[] };
type Version = {
  work: Work;
  position: ReturnType<typeof positionOf>;
  output?: HTMLElement;
  failed?: boolean;
  repairs: number;
};
const maxRepairs = 3;

// The model, revision and target are fixed for the lifetime of one ReadingTask.
function inputKey({ text, code }: ReadingUnit) {
  return JSON.stringify([text, code]);
}

export class ReadingTask {
  private controller = new AbortController();
  private resetLayout?: () => void;
  private outputs = new Set<HTMLElement>();
  private outputOwner = crypto.getRandomValues(new Uint32Array(2)).join('-');
  private outputSelector = `span[data-transhin][data-transhin-owner="${this.outputOwner}"]`;
  private generated = new WeakSet<Element>();
  private hints = new Map<ReadingUnit, HTMLElement>();
  private active = new Map<ReadingUnit, Version>();
  private inputs = new Map<string, Work>();
  private queue: ReadingUnit[] = [];
  private scrollY = window.scrollY;
  private direction: 'up' | 'down' = 'down';
  private nextRequest = 0;
  private running = false;
  private total = 0;
  private stabilizing = false;
  private skipped = 0;
  private paused = false;
  private activation = 0;
  private failed = 0;
  private issue?: TaskProgress['issue'];

  constructor(
    private language: InterfaceLanguage,
    readonly selection: Selection,
    private publish: () => void,
  ) {}

  get progress(): TaskProgress {
    const completed = this.outputs.size;
    const pending = this.total - completed - this.failed - this.skipped;
    return {
      phase: this.controller.signal.aborted ? 'cancelled'
        : this.paused ? 'paused' : 'running',
      stabilizing: this.stabilizing,
      waiting: this.nextRequest > Date.now(),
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
    watchReading(document, this.selection.target, this.controller.signal, (units, stabilizing, expired) => {
      this.stabilizing = stabilizing;
      for (const unit of expired) this.expire(unit);
      if (expired.length) this.queue = this.queue.filter(unit => this.active.has(unit));
      for (const unit of units) this.admit(unit);
      this.publish();
      if (units.length) void this.drain();
    }, changes => this.checkOutputs(changes));
    this.publish();
    return true;
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    this.publish();
    if (!paused) void this.drain();
  }

  activate() {
    this.activation++;
    void this.drain();
  }

  private get canDispatch() {
    return !this.controller.signal.aborted && !this.paused && !document.hidden;
  }

  private async drain() {
    const { signal } = this.controller;
    if (this.running || !this.canDispatch) return;
    this.running = true;
    try {
      while (this.queue.length && this.canDispatch) {
        const delay = this.nextRequest - Date.now();
        if (delay > 0) {
          this.publish();
          await wait(delay, signal);
          if (signal.aborted) return;
          this.publish();
          continue;
        }
        const activation = this.activation;
        // A list item or section may contain other independent passages.
        const range = document.createRange();
        const positions = this.queue.map(({ start, end, node }) => {
          if (start.parentNode !== node || end.parentNode !== node) return node.getBoundingClientRect();
          range.setStartBefore(start);
          range.setEndAfter(end);
          return range.getBoundingClientRect();
        });
        const index = nextReadingIndex(positions, {
          height: innerHeight, width: innerWidth, direction: this.direction,
        }, (a, b) => !!(this.queue[a]!.end.compareDocumentPosition(this.queue[b]!.end)
          & Node.DOCUMENT_POSITION_FOLLOWING));
        // Keep every position in the queue until the shared request settles.
        // Its original sender can disappear while another position joins it.
        const unit = this.queue[index]!;
        if (!isCurrent(unit)) {
          this.queue.splice(index, 1);
          this.expire(unit);
          this.publish();
          continue;
        }
        const { work } = this.active.get(unit)!;
        const paragraphs = [{ id: unit.id, text: unit.text }];
        const reply = await request({ ...this.selection, paragraphs }, signal, work.retries);
        if (signal.aborted) return;
        if ('inactive' in reply) {
          // Don't miss a reactivation that crossed the inactive reply in transit.
          if (activation === this.activation) return;
          continue;
        }
        if ('waitUntil' in reply) {
          this.nextRequest = reply.waitUntil;
          continue;
        }
        const deadline = retryDeadline(reply, work.retries);
        if (deadline) {
          this.nextRequest = deadline;
          if (work.retries < 2) {
            work.retries++;
            continue;
          }
        }
        this.finishWork(work, unit, reply);
      }
    } finally {
      this.running = false;
    }
  }

  private admit(unit: ReadingUnit) {
    if (!isCurrent(unit)) return;
    const key = inputKey(unit);
    const work: Work = this.inputs.get(key) ?? { retries: 0, retired: [] };
    this.inputs.set(key, work);
    const index = work.retired.findIndex(version => samePosition(version.position, unit));
    const previous = index < 0 ? undefined : work.retired.splice(index, 1)[0]!;
    if (previous) this.skipped--;
    else this.total++;
    const version = { repairs: 0, ...previous, work, position: positionOf(unit) };
    this.active.set(unit, version);
    if (previous && previous.position.path[0]!.ref.deref() !== unit.node
      && (previous.failed || work.translation)) version.repairs++;
    if (version.repairs > maxRepairs + 1) {
      version.failed = true;
      this.failed++;
    } else if (work.failed || previous?.failed || version.repairs > maxRepairs) this.showRetry(unit);
    else if (work.translation) this.display(unit, work.translation);
    else this.queue.push(unit);
  }

  private expire(unit: ReadingUnit) {
    const version = this.active.get(unit);
    if (!version) return;
    this.active.delete(unit);
    version.work.retired.push(version);
    this.skipped++;
    if (version.output) {
      version.output.remove();
      this.outputs.delete(version.output);
      version.output = undefined;
    }
    if (version.failed) this.failed--;
    this.hints.get(unit)?.remove();
    this.hints.delete(unit);
  }

  private finishWork(work: Work, sender: ReadingUnit, reply: TranslationReply) {
    const error = 'error' in reply ? reply.error : undefined;
    if (error === 'auth' || error === 'quota' || error === 'permission' || error === 'changed') {
      this.issue = { code: error, modelId: this.selection.model.modelId };
      if (error !== 'changed' && this.active.has(sender)) this.failed++;
      this.cancel();
      return;
    }
    const match = 'translations' in reply && reply.translations.find(item => item.id === sender.id);
    if (match && restoreCode(match.text, sender.code) !== undefined) work.translation = match.text;
    // A replacement can still be settling with no live recipient at this point.
    work.failed = !work.translation;
    const remaining: ReadingUnit[] = [];
    for (const unit of this.queue) {
      if (this.active.get(unit)?.work !== work) {
        remaining.push(unit);
        continue;
      }
      this.hints.get(unit)?.remove();
      this.hints.delete(unit);
      if (!isCurrent(unit)) this.expire(unit);
      else if (work.translation) this.display(unit, work.translation);
      else this.showRetry(unit);
    }
    this.queue = remaining;
    this.publish();
  }

  stopAccount(code: 'auth' | 'quota') {
    if (this.controller.signal.aborted) return;
    this.issue = { code, modelId: this.selection.model.modelId };
    this.cancel();
  }

  private display(unit: ReadingUnit, text: string) {
    const output = render(unit, text);
    if (!output) return this.showRetry(unit);
    const version = this.active.get(unit)!;
    version.output = output;
    this.outputs.add(output);
    this.track(output);
  }

  private track(output: HTMLElement) {
    output.dataset.transhinOwner = this.outputOwner;
    this.generated.add(output);
    // Scroll anchoring after our DOM write is not a change in reading direction.
    this.scrollY = window.scrollY;
  }

  private removeCopy(node: Element) {
    if (this.generated.has(node)) return;
    // A site may reuse the wrapper for controls or its own text.
    for (const original of this.outputs) if (node.isEqualNode(original)) return node.remove();
    for (const hint of this.hints.values()) if (node.isEqualNode(hint)) return node.remove();
  }

  private checkOutputs(changes: MutationRecord[]) {
    // Sites may clone a rendered subtree, including a stale translation or a
    // retry button without its listener. Only this task's originals can stay.
    let checkAnchors = false;
    for (const change of changes) {
      if (change.removedNodes.length) checkAnchors = true;
      for (const node of change.addedNodes) {
        if (node instanceof Element && this.generated.has(node)) continue;
        checkAnchors = true;
        if (!(node instanceof Element)) continue;
        if (node.matches(this.outputSelector)) this.removeCopy(node);
        for (const clone of node.querySelectorAll(this.outputSelector)) this.removeCopy(clone);
      }
    }
    if (checkAnchors) return () => this.repairAnchors();
  }

  private repairAnchors() {
    for (const [unit, version] of this.active) {
      if (version.position.end.deref() !== unit.end || version.position.path[0]!.ref.deref() !== unit.node) {
        version.position = positionOf(unit);
      }
      const output = version.output ?? this.hints.get(unit);
      if (!output || unit.end.nextSibling === output || !isCurrent(unit)) continue;
      if (version.repairs < maxRepairs) {
        version.repairs++;
        unit.end.after(output);
        this.scrollY = window.scrollY;
      } else if (version.output) {
        output.remove();
        this.outputs.delete(output);
        version.output = undefined;
        this.showRetry(unit);
        this.publish();
      }
    }
  }

  private showRetry(unit: ReadingUnit) {
    const version = this.active.get(unit)!;
    version.failed = true;
    this.failed++;
    const hint = showFailure(unit, this.language, () => {
      if (this.controller.signal.aborted || !this.active.has(unit) || !isCurrent(unit)) return;
      version.failed = false;
      version.repairs = 0;
      this.failed--;
      if (version.work.translation) {
        this.hints.get(unit)?.remove();
        this.hints.delete(unit);
        this.display(unit, version.work.translation);
      } else {
        version.work.retries = 0;
        version.work.failed = false;
        this.queue.unshift(unit);
      }
      this.publish();
      void this.drain();
    });
    this.hints.set(unit, hint);
    this.track(hint);
  }

  private stop() {
    this.controller.abort();
    this.stabilizing = false;
    this.queue.length = 0;
    this.active.clear();
    this.inputs.clear();
    for (const hint of this.hints.values()) hint.remove();
    this.hints.clear();
  }

  cancel() {
    this.stop();
    this.publish();
  }

  restore() {
    this.stop();
    for (const output of this.outputs) output.remove();
    // A site can clone translated paragraphs after cancellation stops observation.
    for (const clone of document.querySelectorAll(this.outputSelector)) this.removeCopy(clone);
    this.outputs.clear();
    this.resetLayout?.();
  }
}
