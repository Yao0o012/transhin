import { isCurrent, readDocument, render, type ReadingUnit } from './document';
import { filterUnits } from './language';
import { showFailure } from './failure';
import type { InterfaceLanguage, Selection, TranslationReply, TranslationRequest } from './protocol';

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
  private outputs = new Map<ReadingUnit, HTMLElement>();
  private queue: ReadingUnit[] = [];
  private running = false;

  constructor(private language: InterfaceLanguage) {}

  // Acknowledge startup after local filtering, without waiting for the first model response.
  async run(selection: Selection) {
    const units = await filterUnits(readDocument(), selection.target);
    if (!units.length || this.controller.signal.aborted) return false;
    this.queue = units;
    void this.drain(selection);
    return true;
  }

  private async drain(selection: Selection) {
    const { signal } = this.controller;
    if (this.running || signal.aborted) return;
    this.running = true;
    try {
      while (this.queue.length && !signal.aborted) {
        const unit = this.queue.shift()!;
        if (!isCurrent(unit)) {
          this.clearOutput(unit);
          continue;
        }

        const paragraphs = [{ id: unit.id, text: unit.text }];
        const reply = await request({ ...selection, paragraphs }, signal);
        if (signal.aborted) return;
        this.clearOutput(unit);
        if ('error' in reply && (reply.error === 'auth' || reply.error === 'permission')) {
          this.controller.abort();
          return;
        }
        if (!isCurrent(unit)) continue;
        const match = 'translations' in reply && reply.translations.find(item => item.id === unit.id);
        const output = match ? render(unit, match.text) : undefined;
        this.outputs.set(unit, output ?? showFailure(unit, this.language, () => {
          this.queue.unshift(unit);
          void this.drain(selection);
        }));
      }
    } finally {
      this.running = false;
    }
  }

  private clearOutput(unit: ReadingUnit) {
    this.outputs.get(unit)?.remove();
    this.outputs.delete(unit);
  }

  restore() {
    this.controller.abort();
    this.queue.length = 0;
    for (const output of this.outputs.values()) output.remove();
    this.outputs.clear();
  }
}
