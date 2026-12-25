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
  private outputs = new Map<ReadingUnit, HTMLElement>();
  private queue: { unit: ReadingUnit; retries: number }[] = [];
  private nextRequest = 0;
  private running = false;

  constructor(private language: InterfaceLanguage) {}

  // Acknowledge startup after local filtering, without waiting for the first model response.
  async run(selection: Selection) {
    const units = await filterUnits(readDocument(), selection.target);
    if (!units.length || this.controller.signal.aborted) return false;
    this.queue = units.map(unit => ({ unit, retries: 0 }));
    void this.drain(selection);
    return true;
  }

  private async drain(selection: Selection) {
    const { signal } = this.controller;
    if (this.running || signal.aborted) return;
    this.running = true;
    try {
      while (this.queue.length && !signal.aborted) {
        const delay = this.nextRequest - Date.now();
        if (delay > 0) {
          await wait(delay, signal);
          continue;
        }
        const { unit, retries } = this.queue.shift()!;
        if (!isCurrent(unit)) {
          this.clearOutput(unit);
          continue;
        }

        const paragraphs = [{ id: unit.id, text: unit.text }];
        const reply = await request({ ...selection, paragraphs }, signal);
        if (signal.aborted) return;
        if ('error' in reply && (reply.error === 'network' || reply.error === 'rate')) {
          const backoff = (reply.error === 'rate' ? 1000 : 500) * 2 ** retries;
          this.nextRequest = Math.max(reply.retryAt ?? 0, Date.now() + backoff);
          if (retries < 2) {
            this.queue.unshift({ unit, retries: retries + 1 });
            continue;
          }
        }
        this.clearOutput(unit);
        if ('error' in reply && (reply.error === 'auth' || reply.error === 'permission')) {
          this.controller.abort();
          return;
        }
        if (!isCurrent(unit)) continue;
        const match = 'translations' in reply && reply.translations.find(item => item.id === unit.id);
        const output = match ? render(unit, match.text) : undefined;
        this.outputs.set(unit, output ?? showFailure(unit, this.language, () => {
          this.queue.unshift({ unit, retries: 0 });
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
