import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export type View = { nodeId: number; nodeName: string; attributes?: string[]; children?: View[] };

export function descendants(node: View): View[] {
  return [node, ...(node.children ?? []).flatMap(descendants)];
}

type MatchedRule = { rule: { style: { cssProperties: { name: string; value: string }[] } } };

type Send = {
  (method: 'DOM.getDocument'): Promise<{ root: View }>;
  (method: 'CSS.getMatchedStylesForNode', params: { nodeId: number }): Promise<{ matchedCSSRules: MatchedRule[] }>;
  (method: 'DOM.dispatchKeyEvent' | 'DOM.dispatchMouseEvent', params: object): Promise<void>;
};

// The native browser window is outside any Playwright Page. Chromium's
// UI DevTools exposes its widgets on a port unique to the temporary profile.
export async function withBrowserUI(
  profile: string, use: (send: Send) => Promise<void>,
) {
  const port = (await readFile(join(profile, 'UIDevToolsActivePort'), 'utf8')).trim();
  const socket = new WebSocket(`ws://127.0.0.1:${port}/0`);
  const signal = AbortSignal.timeout(8000);
  let id = 0;
  async function send(method: string, params = {}) {
    socket.send(JSON.stringify({ id: ++id, method, params }));
    for (;;) {
      const [response] = await once(socket, 'message', { signal });
      const message = JSON.parse(response.data);
      if (message.id !== id) continue;
      if (message.error) throw Error(message.error.message);
      return message.result;
    }
  }
  try {
    await once(socket, 'open', { signal });
    await use(send);
  } finally {
    socket.close();
  }
}

// Send the keystroke to Chromium's browser window, where extension accelerators
// are registered. Playwright's page.keyboard targets a renderer instead.
export async function shortcut(profile: string, key: string) {
  if (!/^[A-Z1-9]$/.test(key)) throw new Error('Expected an uppercase letter or digit');
  await withBrowserUI(profile, async send => {
    const { root } = await send('DOM.getDocument');
    // Headless Chromium can report both the original and a newly opened Incognito window as active.
    const window = descendants(root).findLast(node => node.nodeName === 'Widget'
      && node.attributes?.includes('BrowserWidget') && node.attributes.includes('true'));
    if (!window) throw new Error('No active Chromium browser window');
    const keyCode = key.charCodeAt(0);
    // Chromium ui::DomCode (USB HID page 7) and ui::EventFlags (Shift + Command or Control).
    const code = key >= 'A' ? 0x70004 + keyCode - 65 : 0x7001e + keyCode - 49;
    const flags = 2 | (process.platform === 'darwin' ? 16 : 4);
    for (const type of ['keyPressed', 'keyReleased']) {
      await send('DOM.dispatchKeyEvent', {
        nodeId: window.nodeId, event: { type, code, key: 0, keyCode, flags, isChar: false },
      });
    }
  });
}
