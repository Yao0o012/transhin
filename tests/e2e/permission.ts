import { setTimeout as delay } from 'node:timers/promises';
import { expect } from '@playwright/test';
import { descendants, withBrowserUI, type View } from './browserUI';

export async function answerPermission(profile: string, allow: boolean) {
  await withBrowserUI(profile, async send => {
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
  });
}
