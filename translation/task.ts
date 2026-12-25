import { isCurrent, readDocument, render, type ReadingUnit } from './document';
import { filterUnits } from './language';
import type { Selection, TranslationReply, TranslationRequest } from './protocol';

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
  private outputs: HTMLElement[] = [];

  async run(selection: Selection) {
    const units = await filterUnits(readDocument(), selection.target);
    if (!units.length || this.controller.signal.aborted) return false;
    void this.translate(units, selection);
    return true;
  }

  private async translate(units: ReadingUnit[], selection: Selection) {
    const { signal } = this.controller;
    for (const unit of units) {
      if (!isCurrent(unit)) continue;
      const paragraphs = [{ id: unit.id, text: unit.text }];
      const reply = await request({ ...selection, paragraphs }, signal);
      if (signal.aborted || 'error' in reply) return;
      const match = reply.translations.find(item => item?.id === unit.id);
      if (typeof match?.text === 'string' && match.text.trim() && isCurrent(unit)) {
        const output = render(unit, match.text);
        if (output) this.outputs.push(output);
      }
    }
  }

  restore() {
    this.controller.abort();
    for (const output of this.outputs) output.remove();
    this.outputs.length = 0;
  }
}
