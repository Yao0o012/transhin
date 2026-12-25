import { isCurrent, readDocument, render, type ReadingUnit } from './document';
import { filterUnits } from './language';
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

export class ReadingTask {
  private controller = new AbortController();
  private outputs = new Set<HTMLElement>();
  private hints = new Map<ReadingUnit, HTMLElement>();
  private queue: ReadingUnit[] = [];
  private running = false;
  private pending = 0;
  private paused = false;
  private activation = 0;
  private failed = 0;

  constructor(
    private language: InterfaceLanguage,
    readonly selection: Selection,
    private publish: () => void,
  ) {}

  get progress(): TaskProgress {
    return {
      phase: this.controller.signal.aborted ? 'cancelled'
        : !this.pending ? 'finished' : this.paused ? 'paused' : 'running',
      completed: this.outputs.size,
      failed: this.failed,
      pending: this.pending,
    };
  }

  // Acknowledge startup after local filtering, without waiting for the first model response.
  async run() {
    const units = await filterUnits(readDocument(), this.selection.target);
    if (!units.length || this.controller.signal.aborted) return false;
    this.queue = units;
    this.pending = units.length;
    this.publish();
    void this.drain();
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
        const activation = this.activation;
        const unit = this.queue.shift()!;
        const paragraphs = [{ id: unit.id, text: unit.text }];
        const reply = isCurrent(unit) ? await request({ ...this.selection, paragraphs }, signal) : undefined;
        if (signal.aborted) return;
        if (reply && 'inactive' in reply) {
          this.queue.unshift(unit);
          // Don't miss a reactivation that crossed the inactive reply in transit.
          if (activation === this.activation) return;
          continue;
        }
        this.hints.get(unit)?.remove();
        this.hints.delete(unit);
        this.pending--;
        if (reply && 'error' in reply && (reply.error === 'auth' || reply.error === 'permission')) {
          this.failed++;
          this.cancel();
          return;
        }
        if (reply && isCurrent(unit)) {
          const match = 'translations' in reply && reply.translations.find(item => item.id === unit.id);
          const output = match ? render(unit, match.text) : undefined;
          if (output) this.outputs.add(output);
          else this.showRetry(unit);
        }
        this.publish();
      }
    } finally {
      this.running = false;
    }
  }

  private showRetry(unit: ReadingUnit) {
    this.failed++;
    this.hints.set(unit, showFailure(unit, this.language, () => {
      if (this.controller.signal.aborted) return;
      this.failed--;
      this.pending++;
      this.queue.unshift(unit);
      this.publish();
      void this.drain();
    }));
  }

  private stop() {
    this.controller.abort();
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
  }
}
