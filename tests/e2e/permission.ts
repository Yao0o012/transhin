import { setTimeout as delay } from 'node:timers/promises';
import { expect } from '@playwright/test';
import { descendants, withBrowserUI, type View } from './browserUI';

export async function answerPermission(profile: string, allow: boolean) {
  await withBrowserUI(profile, async send => {
    const dialog = async () => {
      const { root } = await send('DOM.getDocument');
      return descendants(root).find(node =>
        node.nodeName === 'Widget' && node.attributes?.includes('ExtensionInstallDialogView'));
    };
    let buttons: View[] = [];
    await expect.poll(async () => {
      const current = await dialog();
      buttons = current ? descendants(current).filter(node => node.attributes?.includes('MdTextButton')) : [];
      return buttons.length;
    }).toBe(2);
    const accept = process.platform === 'win32' ? 0 : 1;
    // Chrome can still ignore a click just as Allow becomes enabled. Keep the
    // native dialog's input guard and check readiness even when choosing Cancel.
    await delay(750);
    await expect.poll(async () => {
      const { matchedCSSRules } = await send('CSS.getMatchedStylesForNode', { nodeId: buttons[accept]!.nodeId });
      return matchedCSSRules.some(({ rule }) => rule.style.cssProperties.some(
        property => property.name === 'EnabledInViewsSubtree' && property.value === 'true',
      ));
    }, { intervals: [100] }).toBe(true);
    const nodeId = buttons[allow ? accept : 1 - accept]!.nodeId;
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('DOM.dispatchMouseEvent', {
        nodeId, event: { type, x: 10, y: 10, button: 'left', wheelDirection: 'none' },
      });
    }
    await expect.poll(async () => (await dialog())?.nodeId).toBeUndefined();
  });
}
