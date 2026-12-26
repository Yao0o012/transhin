import { parseHTML } from 'linkedom';
import { afterEach, expect, test, vi } from 'vitest';
import { watchReading } from './stability';

afterEach(() => { vi.useRealTimers(); });

test('C19 · a fractional time origin does not delay the last edit beyond one second', async () => {
  vi.useFakeTimers();
  const { document } = parseHTML('<html><body><p>First.</p><p>Draft.</p><p>Last.</p></body></html>');
  const controller = new AbortController();
  const ready: string[][] = [];
  await vi.advanceTimersByTimeAsync(24.4);
  watchReading(document, 'Simplified Chinese', controller.signal, units => {
    if (units.length) ready.push(units.map(unit => unit.text));
  });
  await vi.advanceTimersByTimeAsync(200);
  document.querySelectorAll('p')[1]!.textContent = 'Final version.';
  await vi.advanceTimersByTimeAsync(799);
  expect(ready).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(ready).toEqual([['First.', 'Last.']]);
  await vi.advanceTimersByTimeAsync(199);
  expect(ready).toEqual([['First.', 'Last.']]);
  await vi.advanceTimersByTimeAsync(1);
  expect(ready).toEqual([['First.', 'Last.'], ['Final version.']]);
  controller.abort();
});

test('B16 · a streaming reply already on the page waits independently of a new comment', async () => {
  vi.useFakeTimers();
  const { document } = parseHTML('<html><body><p>First draft.</p></body></html>');
  const controller = new AbortController();
  const ready: string[] = [];
  watchReading(document, 'Simplified Chinese', controller.signal, units => {
    ready.push(...units.map(unit => unit.text));
  });
  const reply = document.querySelector('p')!;
  const comment = document.createElement('p');
  comment.textContent = 'One comment.';
  document.body.append(comment);

  for (let i = 1; i <= 6; i++) {
    await vi.advanceTimersByTimeAsync(200);
    reply.firstChild!.textContent = 'Draft ' + i;
    comment.style.color = i % 2 ? 'red' : 'blue';
    comment.textContent = i % 2 ? 'One   comment.' : 'One comment.';
    expect(ready).toEqual(i < 5 ? [] : ['One comment.']);
  }
  await vi.advanceTimersByTimeAsync(999);
  expect(ready).toEqual(['One comment.']);
  await vi.advanceTimersByTimeAsync(1);
  expect(ready).toEqual(['One comment.', 'Draft 6']);
  await vi.advanceTimersByTimeAsync(2000);
  expect(ready).toEqual(['One comment.', 'Draft 6']);
  controller.abort();
});

test('B16 · changes to protected text or readability restart only that passage’s clock', async () => {
  vi.useFakeTimers();
  const { document } = parseHTML(`<html><body>
    <p>Run <code>example</code> here.</p>
    <p>Another paragraph.</p>
    <p>Old draft.</p>
  </body></html>`);
  const controller = new AbortController();
  const ready: string[] = [];
  watchReading(document, 'Simplified Chinese', controller.signal, units => {
    ready.push(...units.map(unit => [unit.text, ...unit.code].join(' ')));
  });
  await vi.advanceTimersByTimeAsync(400);
  document.querySelector('code')!.textContent = 'updated';
  const passage = document.querySelectorAll('p')[1]!;
  passage.hidden = true;
  await vi.advanceTimersByTimeAsync(400);
  passage.hidden = false;
  await vi.advanceTimersByTimeAsync(200);
  expect(ready).toEqual(['Old draft.']);
  await vi.advanceTimersByTimeAsync(400);
  expect(ready).toEqual(['Old draft.', 'Run [[CODE_0]] here. updated']);
  await vi.advanceTimersByTimeAsync(400);
  expect(ready).toEqual(['Old draft.', 'Run [[CODE_0]] here. updated', 'Another paragraph.']);
  controller.abort();
});

test('B16 · reflowing equivalent text across inline elements does not restart the wait', async () => {
  vi.useFakeTimers();
  const { document } = parseHTML('<html><body><p>One comment.</p></body></html>');
  const controller = new AbortController();
  const ready: string[] = [];
  watchReading(document, 'Simplified Chinese', controller.signal, units => {
    ready.push(...units.map(unit => unit.text));
  });
  await vi.advanceTimersByTimeAsync(800);
  const paragraph = document.querySelector('p')!;
  paragraph.firstChild!.textContent = 'One ';
  paragraph.insertAdjacentHTML('beforeend', '<em>  comment.</em>');
  await vi.advanceTimersByTimeAsync(200);
  expect(ready).toEqual(['One comment.']);
  controller.abort();
});

test('B17/B20 · only accepted versions expire while an edited passage settles', async () => {
  vi.useFakeTimers();
  const { document } = parseHTML('<html><body><p>First.</p><p>无需翻译。</p></body></html>');
  const controller = new AbortController();
  const changes: string[] = [];
  watchReading(document, 'Simplified Chinese', controller.signal, (ready, _, expired) => {
    changes.push(...expired.map(unit => 'skip ' + unit.text), ...ready.map(unit => 'add ' + unit.text));
  });
  await vi.advanceTimersByTimeAsync(1000);
  expect(changes).toEqual(['add First.']);
  document.querySelectorAll('p')[1]!.remove();
  const paragraph = document.querySelector('p')!;
  paragraph.textContent = 'Draft.';
  await vi.advanceTimersByTimeAsync(0);
  expect(changes).toEqual(['add First.', 'skip First.']);
  await vi.advanceTimersByTimeAsync(200);
  paragraph.textContent = 'Final.';
  await vi.advanceTimersByTimeAsync(999);
  expect(changes).toEqual(['add First.', 'skip First.']);
  await vi.advanceTimersByTimeAsync(1);
  expect(changes).toEqual(['add First.', 'skip First.', 'add Final.']);
  controller.abort();
});

test('B16/B18 · rebuilding the same issue header preserves its settling time and keeps a new copy independent', async () => {
  vi.useFakeTimers();
  const heading = '<header id="issue"><h1>Fix toolbar focus</h1></header>';
  const { document } = parseHTML('<html><body>' + heading + '</body></html>');
  const controller = new AbortController();
  const ready: string[] = [];
  watchReading(document, 'Simplified Chinese', controller.signal, units => {
    ready.push(...units.map(unit => unit.node.parentElement!.id));
  });
  await vi.advanceTimersByTimeAsync(800);
  document.body.innerHTML = '<header id="another"><h1>Fix toolbar focus</h1></header>' + heading;
  await vi.advanceTimersByTimeAsync(199);
  expect(ready).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(ready).toEqual(['issue']);
  await vi.advanceTimersByTimeAsync(800);
  expect(ready).toEqual(['issue', 'another']);
  controller.abort();
});

test('D06 · moving a live paragraph past a heading in the same container retires only the moved position', async () => {
  vi.useFakeTimers();
  const { document } = parseHTML('<html><body><p>Check the port.</p><p>It is open.</p><h2>Business.</h2><p>Check the shop.</p></body></html>');
  const controller = new AbortController();
  const changes: string[] = [];
  watchReading(document, 'Simplified Chinese', controller.signal, (ready, _, expired) => {
    changes.push(...expired.map(unit => 'skip ' + unit.text), ...ready.map(unit => 'add ' + unit.text));
  });
  await vi.advanceTimersByTimeAsync(1000);
  expect(changes.splice(0)).toEqual(['add Check the port.', 'add It is open.', 'add Business.', 'add Check the shop.']);
  const statement = document.querySelectorAll('p')[1]!;
  document.body.append(statement);
  await vi.advanceTimersByTimeAsync(999);
  expect(changes).toEqual(['skip It is open.']);
  await vi.advanceTimersByTimeAsync(1);
  expect(changes).toEqual(['skip It is open.', 'add It is open.']);
  controller.abort();
});
