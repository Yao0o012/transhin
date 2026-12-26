import { afterEach, expect, test, vi } from 'vitest';
import { request } from './client';
import type { DispatchCheck, TranslationReply, TranslationRequest } from './protocol';

afterEach(() => vi.unstubAllGlobals());

type Message = DispatchCheck | (TranslationReply & { receiptRequired?: boolean });

function connection() {
  const outgoing: unknown[] = [];
  let receive: (message: Message) => void;
  let closed = false;
  return {
    onMessage: { addListener(listener: typeof receive) { receive = listener; } },
    onDisconnect: { addListener() {} },
    postMessage(message: unknown) { outgoing.push(message); },
    disconnect() { closed = true; },
    deliver(message: Message) { receive(message); },
    get closed() { return closed; },
    outgoing,
  };
}

test('D20/D27 · withdrawing one batch leaves other receipts and task cancellation on their own connections', async () => {
  const ports = [connection(), connection(), connection()];
  let count = 0;
  vi.stubGlobal('chrome', { runtime: { connect: () => ports[count++] } });
  const task = new AbortController();
  const input = (id: string): TranslationRequest => ({
    model: { id: 'example', baseUrl: 'https://model.test/v1', provider: 'custom', modelId: 'chat', revision: 1 },
    target: 'Simplified Chinese', style: 'general', glossaryRevision: '',
    paragraphs: [{ id, text: id + ' source.' }],
  });
  const first = request(input('first'), task.signal, () => true);
  const second = request(input('second'), task.signal, () => false);
  const third = request(input('third'), task.signal, () => true);
  for (const port of ports) port.deliver({ verify: true });
  expect(await second).toEqual({ withdrawn: true });
  expect(ports.map(port => port.closed)).toEqual([false, true, false]);
  expect(ports[1]!.outgoing).not.toContainEqual({ confirmed: true });
  ports[2]!.deliver({ translations: [{ id: 'third', text: '第三段' }], receiptRequired: true });
  (await third).acknowledge!(['third']);
  expect(ports[2]!.outgoing.at(-1)).toEqual({ accepted: ['third'] });
  expect(ports[0]!.outgoing.at(-1)).toEqual({ confirmed: true });
  expect(ports.map(port => port.closed)).toEqual([false, true, true]);
  task.abort();
  await first;
  expect(ports.every(port => port.closed)).toBe(true);
});
