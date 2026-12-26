import { request } from './client';
import { isCurrent, prepareLayout, render, type ReadingUnit } from './document';
import { sameText, watchReading } from './stability';
import { nextReadingIndex } from './viewport';
import { showFailure } from './failure';
import type { InterfaceLanguage, Selection, TaskProgress, TranslationReply } from './protocol';

type Version = { retries: number; output?: HTMLElement; translation?: string; failed?: boolean };

function wait(delay: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const timer = setTimeout(finish, Math.min(delay, 2_147_483_647));
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish);
  });
}

export class ReadingTask {
  private controller = new AbortController();
  private resetLayout?: () => void;
  private outputs = new Set<HTMLElement>();
  private hints = new Map<ReadingUnit, HTMLElement>();
  private active = new Map<ReadingUnit, Version>();
  private retired = new WeakMap<HTMLElement, { unit: ReadingUnit; version: Version }[]>();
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
    });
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
        const unit = this.queue.splice(index, 1)[0]!;
        const paragraphs = [{ id: unit.id, text: unit.text }];
        const reply = isCurrent(unit) ? await request({ ...this.selection, paragraphs }, signal) : undefined;
        if (signal.aborted) return;
        const version = this.active.get(unit);
        if (!version) continue;
        if (reply && 'inactive' in reply) {
          this.queue.unshift(unit);
          // Don't miss a reactivation that crossed the inactive reply in transit.
          if (activation === this.activation) return;
          continue;
        }
        if (reply && 'waitUntil' in reply) {
          this.nextRequest = reply.waitUntil;
          this.queue.unshift(unit);
          continue;
        }
        if (reply && 'error' in reply && (reply.error === 'network' || reply.error === 'rate')) {
          const backoff = (reply.error === 'rate' ? 1000 : 500) * 2 ** version.retries;
          this.nextRequest = Math.max(reply.retryAt ?? 0, Date.now() + backoff);
          if (version.retries < 2) {
            version.retries++;
            this.queue.unshift(unit);
            continue;
          }
        }
        this.finishUnit(unit, reply);
        // Scroll anchoring after our DOM write is not a change in reading direction.
        this.scrollY = window.scrollY;
      }
    } finally {
      this.running = false;
    }
  }

  private admit(unit: ReadingUnit) {
    if (!isCurrent(unit)) return;
    // A list item can have passages on both sides of a nested list. Prefer a live
    // anchor; a rewrite may also have replaced all the old passage's text nodes.
    const history = this.retired.get(unit.node);
    const index = history?.findIndex(({ unit: old }) => sameText(old, unit)
      && (old.start === unit.start || old.end === unit.end || !old.end.isConnected)) ?? -1;
    const previous = index < 0 ? undefined : history!.splice(index, 1)[0]!.version;
    if (previous) this.skipped--;
    else this.total++;
    this.active.set(unit, previous ?? { retries: 0 });
    if (previous?.translation) this.display(unit, previous.translation);
    else if (previous?.failed) this.showRetry(unit);
    else this.queue.push(unit);
  }

  private expire(unit: ReadingUnit) {
    const version = this.active.get(unit);
    if (!version) return;
    this.active.delete(unit);
    if (!this.retired.has(unit.node)) this.retired.set(unit.node, []);
    this.retired.get(unit.node)!.push({ unit, version });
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

  private finishUnit(unit: ReadingUnit, reply?: TranslationReply) {
    this.hints.get(unit)?.remove();
    this.hints.delete(unit);
    const error = reply && 'error' in reply ? reply.error : undefined;
    if (error === 'auth' || error === 'quota' || error === 'permission' || error === 'changed') {
      this.issue = { code: error, modelId: this.selection.model.modelId };
      if (error !== 'changed') this.failed++;
      this.cancel();
      return;
    }
    if (!reply || !isCurrent(unit)) {
      this.expire(unit);
    } else {
      const match = 'translations' in reply && reply.translations.find(item => item.id === unit.id);
      if (match) this.display(unit, match.text);
      else this.showRetry(unit);
    }
    this.publish();
  }

  private display(unit: ReadingUnit, text: string) {
    const output = render(unit, text);
    if (!output) return this.showRetry(unit);
    const version = this.active.get(unit)!;
    version.output = output;
    version.translation = text;
    this.outputs.add(output);
  }

  private showRetry(unit: ReadingUnit) {
    const version = this.active.get(unit)!;
    version.failed = true;
    this.failed++;
    this.hints.set(unit, showFailure(unit, this.language, () => {
      if (this.controller.signal.aborted || !this.active.has(unit) || !isCurrent(unit)) return;
      version.failed = false;
      this.failed--;
      version.retries = 0;
      this.queue.unshift(unit);
      this.publish();
      void this.drain();
    }));
  }

  private stop() {
    this.controller.abort();
    this.stabilizing = false;
    this.queue.length = 0;
    this.active.clear();
    this.retired = new WeakMap();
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
    this.outputs.clear();
    this.resetLayout?.();
  }
}
