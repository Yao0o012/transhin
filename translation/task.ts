import { isCurrent, prepareLayout, render, type ReadingUnit } from './document';
import { watchReading } from './stability';
import { nextReadingIndex } from './viewport';
import { showFailure } from './failure';
import type { InterfaceLanguage, Selection, TaskProgress, TranslationReply, TranslationRequest } from './protocol';

function request(input: TranslationRequest, signal: AbortSignal) {
  return new Promise<TranslationReply>(resolve => {
    const port = chrome.runtime.connect({ name: 'translation' });
    function finish(reply: TranslationReply) {
      signal.removeEventListener('abort', cancel);
      port.disconnect();
      resolve(reply);
    }
    function cancel() {
      finish({ error: 'network' });
    }
    port.onMessage.addListener(finish);
    port.onDisconnect.addListener(cancel);
    signal.addEventListener('abort', cancel);
    port.postMessage(input);
  });
}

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
  private queue: { unit: ReadingUnit; retries: number }[] = [];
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
    watchReading(document, this.selection.target, this.controller.signal, (units, stabilizing) => {
      this.stabilizing = stabilizing;
      for (const unit of units) this.queue.push({ unit, retries: 0 });
      this.total += units.length;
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
        const positions = this.queue.map(({ unit: { start, end, node } }) => {
          if (start.parentNode !== node || end.parentNode !== node) return node.getBoundingClientRect();
          range.setStartBefore(start);
          range.setEndAfter(end);
          return range.getBoundingClientRect();
        });
        const index = nextReadingIndex(positions, {
          height: innerHeight, width: innerWidth, direction: this.direction,
        }, (a, b) => !!(this.queue[a]!.unit.end.compareDocumentPosition(this.queue[b]!.unit.end)
          & Node.DOCUMENT_POSITION_FOLLOWING));
        const { unit, retries } = this.queue.splice(index, 1)[0]!;
        const paragraphs = [{ id: unit.id, text: unit.text }];
        const reply = isCurrent(unit) ? await request({ ...this.selection, paragraphs }, signal) : undefined;
        if (signal.aborted) return;
        if (reply && 'inactive' in reply) {
          this.queue.unshift({ unit, retries });
          // Don't miss a reactivation that crossed the inactive reply in transit.
          if (activation === this.activation) return;
          continue;
        }
        if (reply && 'waitUntil' in reply) {
          this.nextRequest = reply.waitUntil;
          this.queue.unshift({ unit, retries });
          continue;
        }
        if (reply && 'error' in reply && (reply.error === 'network' || reply.error === 'rate')) {
          const backoff = (reply.error === 'rate' ? 1000 : 500) * 2 ** retries;
          this.nextRequest = Math.max(reply.retryAt ?? 0, Date.now() + backoff);
          if (retries < 2) {
            this.queue.unshift({ unit, retries: retries + 1 });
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
      this.skipped++;
    } else {
      const match = 'translations' in reply && reply.translations.find(item => item.id === unit.id);
      const output = match ? render(unit, match.text) : undefined;
      if (output) this.outputs.add(output);
      else this.showRetry(unit);
    }
    this.publish();
  }

  private showRetry(unit: ReadingUnit) {
    this.failed++;
    this.hints.set(unit, showFailure(unit, this.language, () => {
      if (this.controller.signal.aborted) return;
      this.failed--;
      this.queue.unshift({ unit, retries: 0 });
      this.publish();
      void this.drain();
    }));
  }

  private stop() {
    this.controller.abort();
    this.stabilizing = false;
    this.queue.length = 0;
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
