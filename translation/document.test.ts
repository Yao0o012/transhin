import { parseHTML } from 'linkedom';
import { expect, test } from 'vitest';
import { readDocument, render } from './document';

function read(html: string) {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  return readDocument(document);
}

test('collects each passage once in reading order, even when two passages have the same text', () => {
  const units = read(`
    <h1>Getting started</h1>
    <blockquote>Read <a href="/">the full <em>guide</em></a> first.
      <p>This is important.</p>
    </blockquote>
    <ol><li>First step<ul><li>Substep</li></ul>After the substep</li>
        <li><p>This is important.</p></li></ol>
    <table><tr><th>Resource</th><td><p>First link</p><p>Second link</p></td></tr></table>`);
  expect(units.map(unit => unit.text)).toEqual([
    'Getting started', 'Read the full guide first.', 'This is important.',
    'First step', 'Substep', 'After the substep', 'This is important.',
    'Resource', 'First link', 'Second link',
  ]);
  expect(new Set(units.map(unit => unit.id)).size).toBe(units.length);
});

test('sends each inline command as a marker and restores the exact literals in the translation', () => {
  const [passage] = read(`
    <p>Use <code>npm  <b>install</b> &lt;name&gt;</code> before <code>x &amp;&amp; y</code>.</p>`);
  expect(passage!.text).toBe('Use [[CODE_0]] before [[CODE_1]].');
  render(passage!, '在 [[CODE_1]] 前使用 [[CODE_0]]。');
  expect(passage!.node.textContent).toBe(
    'Use npm  install <name> before x && y.在 x && y 前使用 npm  install <name>。',
  );
});

test.each([
  '完全丢失。',
  '重复 [[CODE_0]] [[CODE_0]]。',
  '编号错误 [[CODE_1]]。',
  '额外占位 [[CODE_0]] [[CODE_5]]。',
])('does not insert a result with a missing, duplicate or invented marker: %s', text => {
  const [passage] = read('<p>Run <code>build</code>.</p>');
  expect(render(passage!, text)).toBeUndefined();
  expect(passage!.node.textContent).toBe('Run build.');
});

test('keeps numbers, dates and standalone code local while preserving dated prose', () => {
  const units = read(`
    <p>−14,600.25%</p><p>٢٠٢٦</p><p>2025-11-01</p><p>2025-11-01T12:30:00Z</p>
    <p>12 Jan 2025</p><p>December 31, 2026</p><p>2026年1月9日</p>
    <p><time datetime="2024-01-01">Last year</time></p>
    <pre><code>echo "private"</code></pre><p><code>pnpm start</code></p>
    <p><a href="#"><code>key</code></a> / <kbd>Tab</kbd></p>
    <p>Monday, January 1, 2024</p><p>Jan 21st, 2026</p><p>October 2nd</p>
    <p>2025年2月3日 星期一</p><p>Tuesday, 23rd Sep 2025</p>
    <p>We ship on Monday, January 1, 2024.</p>
    <p>Updated on December 31, 2026.</p><p>January</p>`);
  expect(units.map(unit => unit.text)).toEqual([
    'We ship on Monday, January 1, 2024.', 'Updated on December 31, 2026.', 'January',
  ]);
});

test('keeps article blocks and linked stories separate inside custom and legacy containers', () => {
  const units = read(`
    <reader-frame>
      <article><h2>Usage</h2><p>Install <a href="/lib">our library</a>.</p></article>
    </reader-frame>
    <center><table><tbody>
      <tr><td><span><a href="/a">Short title</a></span></td></tr>
      <tr><td><span><a href="/b">A longer title</a></span></td></tr>
    </tbody></table></center>`);
  expect(units.map(unit => [unit.node.tagName, unit.text])).toEqual([
    ['H2', 'Usage'], ['P', 'Install our library.'], ['TD', 'Short title'], ['TD', 'A longer title'],
  ]);
});

test('never includes controls, editable areas, formulas or extension output inside a readable block', () => {
  const units = read(`
    <nav><p>Navigation</p></nav><div role="menubar">Menu</div><menu><li>Menu item</li></menu>
    <div role="tablist"><a>Tab</a></div><form><label>Name</label><textarea>Draft</textarea></form>
    <div role="form"><p>Editable data</p></div><div contenteditable><p>Draft</p></div>
    <div class="cm-editor"><span>Editor tokens</span></div><div role="math">Math tokens</div>
    <p><button>Send</button><a role="button">Cancel</a><span aria-hidden="true">Icon</span>
       Read <em>only <span hidden>Secret</span>this</em> text.
       <span contenteditable="true">More draft text</span><span data-transhin>Old translation</span>
       <math><mi>Equation</mi></math><span class="katex">Formula</span><mjx-container>Formula</mjx-container>
    </p>`);
  expect(units.map(unit => unit.text)).toEqual(['Read only this text.']);
});

test('page text resembling a marker cannot capture an inline command', () => {
  const [passage] = read('<p>The token [[CODE_0]] is unrelated to <code>pnpm install</code>.</p>');
  expect(passage!.text).toBe('The token [[CODE_0]] is unrelated to [[CODE_1]].');
  const result = render(passage!, '标记 [[CODE_0]] 与 [[CODE_1]] 无关。');
  expect(result?.textContent).toBe('标记 [[CODE_0]] 与 pnpm install 无关。');
});

test('C12 · literal markers split across text nodes cannot borrow a command or the document escape', () => {
  const [unit] = read('<p>Try [[CO<em>DE_0</em>]] before <code>run --private</code> and [[CODE_<span>ESC</span>]].</p>');
  expect(unit!.text).toBe('Try [[CODE_0]] before [[CODE_1]] and [[CODE_2]].');
  const result = render(unit!, '用 [[CODE_1]] 前试试 [[CODE_0]] 和 [[CODE_2]]。');
  expect(result?.textContent).toBe('用 run --private 前试试 [[CODE_0]] 和 [[CODE_ESC]]。');
});

test('isolates linked story titles from Hacker News navigation, site badges and comment controls', () => {
  const units = read(`
    <center><table id="hnmain">
      <tr><td><span class="pagetop"><a href="/">Latest</a> | <a href="/menu">Menu</a></span></td></tr>
      <tr><td class="title"><span class="titleline"><a href="/example">Short story</a>
          <span class="sitebit comhead"> (<a href="/source">example.test</a>)</span></span></td></tr>
      <tr><td class="subtext">12 points by someone | <a href="/hide">hide</a></td></tr>
      <tr><td><a class="morelink" href="/more">More</a></td></tr>
    </table></center>`);
  expect(units.map(unit => unit.text)).toEqual(['Short story']);
});

test('does not reinterpret highlighted code lines as prose', () => {
  const units = read(`
    <code><div>private line one</div><div>private line two</div></code>
    <div role="code"><p>another command</p></div><p>Read carefully.</p>`);
  expect(units.map(unit => unit.text)).toEqual(['Read carefully.']);
});

test('C28 · a source element splitting a grapheme does not create a format instruction', () => {
  const [unit] = read('<p>Read cafe<em>\u0301</em> now.</p>');
  expect(unit!.text).toBe('Read cafe\u0301 now.');
  expect(unit!.formats).toBeUndefined();
});

test('C26 · hidden breaks do not change the command copied from a formatted translation', () => {
  const [unit] = read('<p>Run <code>apply<br hidden>--now</code>.</p>');
  const result = render(unit!, '运行 [[CODE_0]]。', [{ id: unit!.formats![0]!.id, kind: 'code', start: 3, end: 13 }]);
  expect(result?.querySelector('code')?.textContent).toBe('apply--now');
});

test('C28 · a format splitting a grapheme after the local literal expands leaves the entire result plain', () => {
  const [unit] = read('<p>Check <em>this</em> with <code>👩\u200d</code>.</p>');
  const output = render(unit!, '核对本项[[CODE_0]]🔧。', [
    { id: unit!.formats![0]!.id, kind: 'em', start: 2, end: 4 },
    { id: unit!.formats![1]!.id, kind: 'code', start: 4, end: 14 },
  ]);
  expect(output?.textContent).toBe('核对本项👩‍🔧。');
  expect(output?.childElementCount).toBe(0);
});

test('C28 · a command starting inside an original grapheme cannot hide that split behind its marker', () => {
  const [unit] = read('<p>Look at cafe<code>\u0301.sh</code>.</p>');
  expect(unit!.text).toBe('Look at cafe[[CODE_0]].');
  expect(unit!.formats).toBeUndefined();
  expect(render(unit!, '查看 cafe[[CODE_0]]。')?.textContent).toBe('查看 cafe\u0301.sh。');
});
