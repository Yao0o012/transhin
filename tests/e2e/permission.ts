import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect } from '@playwright/test';

type View = { nodeId: number; nodeName: string; attributes?: string[]; children?: View[] };

function descendants(node: View): View[] {
  return [node, ...(node.children ?? []).flatMap(descendants)];
}

// The native host-permission dialog is outside any Playwright Page. Chromium's
// UI DevTools exposes its widgets on a port unique to the temporary profile.
export async function answerPermission(profile: string, allow: boolean) {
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
    let buttons: View[] = [];
    await expect.poll(async () => {
      const { root } = await send('DOM.getDocument');
      const dialog = descendants(root).find(node =>
        node.nodeName === 'Widget' && node.attributes?.includes('ExtensionInstallDialogView'));
      buttons = dialog ? descendants(dialog).filter(node => node.attributes?.includes('MdTextButton')) : [];
      return buttons.length;
    }).toBe(2);
    // Chrome ignores clicks during the native dialog's initial protection period.
    await delay(750);
    const accept = process.platform === 'win32' ? 0 : 1;
    const nodeId = buttons[allow ? accept : 1 - accept]!.nodeId;
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('DOM.dispatchMouseEvent', {
        nodeId, event: { type, x: 10, y: 10, button: 'left', wheelDirection: 'none' },
      });
    }
  } finally {
    socket.close();
  }
}
