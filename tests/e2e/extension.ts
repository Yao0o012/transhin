import { mockModels, type ModelHandler } from './mockModel';
import { answerPermission } from './permission';
import { shortcut } from './browserUI';
import { cp, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, test as base, type BrowserContext, type Page, type Worker } from '@playwright/test';

// A native toolbar popup is attached by Chromium as an 'other' target.
process.env.PW_CHROMIUM_ATTACH_TO_OTHER = '1';
const production = resolve('.output/chrome-mv3');

async function waitForActivation(worker: Worker) {
  await worker.evaluate(async () => {
    const { serviceWorker } = self as unknown as { serviceWorker: ServiceWorker };
    if (serviceWorker.state === 'activated') return;
    await new Promise<void>(resolve => serviceWorker.addEventListener('statechange', () => {
      if (serviceWorker.state === 'activated') resolve();
    }));
  });
}

export type Extension = {
  readonly context: BrowserContext;
  shortcut(key: string): Promise<void>;
  readonly id: string;
  mockModel(baseUrl: string, handler: ModelHandler): void;
  answerPermission(allow: boolean): Promise<void>;
  requests: string[];
  openPopup(tab?: Page): Promise<Page>;
  restart(): Promise<void>;
};

export const test = base.extend<{ extension: Extension; upgradeFrom: string; loadAtStartup: boolean }>({
  upgradeFrom: ['', { option: true }],
  loadAtStartup: [false, { option: true }],
  extension: async ({ locale, colorScheme, upgradeFrom, loadAtStartup }, use) => {
    const profile = await mkdtemp(join(tmpdir(), 'transhin-'));
    // Chrome derives an unpacked extension's ID from its path. Keep both stable across the upgrade.
    const unpacked = upgradeFrom ? join(profile, 'unpacked') : production;
    if (upgradeFrom) await cp(resolve(upgradeFrom), unpacked, { recursive: true });
    // Chrome reports canonical paths. Avoid mistaking /var and /private/var for separate installs.
    const path = loadAtStartup ? await realpath(unpacked) : unpacked;
    const models = await mockModels(profile);
    const requests: string[] = [];
    async function launch() {
      const context = await chromium.launchPersistentContext(profile, {
        channel: process.env.TRANSHIN_TEST_CHROME === '1' ? 'chrome' : 'chromium',
        headless: true,
        viewport: null,
        ignoreDefaultArgs: ['--disable-extensions'],
        locale,
        colorScheme,
        args: [
          ...models.args,
          ...(loadAtStartup ? ['--load-extension=' + path] : []),
          '--enable-unsafe-extension-debugging',
          '--enable-ui-devtools=0',
          '--enable-features=ui-debug-tools-enable-synthetic-events',
        ],
      });
      try {
        context.on('request', request => {
          if (/^https?:/.test(request.url())) requests.push(`${request.method()} ${request.url()}`);
        });
        const browser = await context.browser()!.newBrowserCDPSession();
        if (loadAtStartup) {
          await base.expect.poll(async () => (await browser.send('Extensions.getExtensions')).extensions
            .find(item => item.path === path)?.enabled).toBe(true);
        }
        const { extensions } = await browser.send('Extensions.getExtensions');
        const existing = extensions.find(item => item.path === path && item.enabled);
        const { id } = existing ?? await browser.send('Extensions.loadUnpacked', { path });
        if (!existing || loadAtStartup) {
          const matches = (worker: Worker) => worker.url() === 'chrome-extension://' + id + '/background.js';
          await waitForActivation(context.serviceWorkers().find(matches) ?? await context.waitForEvent('serviceworker', matches));
        }
        return { context, browser, id };
      } catch (error) {
        await context.close();
        throw error;
      }
    }

    let session = await launch();
    let upgradePending = !!upgradeFrom;
    try {
      await use({
        shortcut: key => shortcut(profile, key),
        get context() { return session.context; },
        get id() { return session.id; },
        requests,
        mockModel: models.mockModel,
        answerPermission: allow => answerPermission(profile, allow),
        async restart() {
          if (upgradePending) {
            await rename(path, join(profile, 'previous'));
            await cp(production, path, { recursive: true });
            // Reload the updated unpacked extension before restarting. Replacing
            // files with Chromium shut down can leave the old worker registered.
            const background = 'chrome-extension://' + session.id + '/background.js';
            // Reinstalling via CDP can drop optional grants. Reload a startup
            // extension through the browser's own manager, like an unpacked update.
            const manager = loadAtStartup ? await session.context.newPage() : undefined;
            await manager?.goto('chrome://extensions/');
            const [worker] = await Promise.all([
              session.context.waitForEvent('serviceworker', worker => worker.url() === background),
              manager ? manager.getByRole('button', { name: /Reload|重新加载/ }).click()
                : session.browser.send('Extensions.loadUnpacked', { path }),
            ]);
            await waitForActivation(worker);
            upgradePending = false;
          }
          await session.context.close();
          session = await launch();
        },
        async openPopup(tab = session.context.pages()[0]!) {
          const { context, browser, id } = session;
          await tab.bringToFront();
          // A toolbar click targets the browser tab, not its page or renderer.
          const { targetInfos } = await browser.send('Target.getTargets', {
            filter: [{ type: 'tab' }, { exclude: true }],
          });
          // Each window has an active tab. Do not grant the settings window
          // temporary access when the reader invoked us in another window.
          const selected = targetInfos.filter(target => target.embedderData?.tabActive);
          const active = selected.length === 1 ? selected[0] : selected.find(target => target.url === tab.url());
          if (!active) throw new Error('No active tab');
          const [popup] = await Promise.all([
            context.waitForEvent('page', page => page.url() === `chrome-extension://${id}/popup.html`),
            browser.send('Extensions.triggerAction', { id, targetId: active.targetId }),
          ]);
          return popup;
        },
      });
    } finally {
      await session.context.close();
      models.close();
      await rm(profile, { recursive: true, force: true });
    }
  },
});

export { expect } from '@playwright/test';

export async function allowIncognito(extension: Extension) {
  const details = extension.context.pages()[0]!;
  await details.goto('chrome://extensions/?id=' + extension.id);
  // Changing Incognito access reloads the unpacked extension, which requires Developer mode.
  const toggle = (name: RegExp) => details.getByRole('button', { name }).or(details.getByRole('switch', { name }));
  await toggle(/^Developer mode|^开发者模式/).click();
  const permission = toggle(/^Allow in Incognito|^在无痕模式下启用/);
  await permission.click();
  const state = await permission.getAttribute('role') === 'switch' ? 'aria-checked' : 'aria-pressed';
  await base.expect(permission).toHaveAttribute(state, 'true');
  const browser = await extension.context.browser()!.newBrowserCDPSession();
  await base.expect.poll(async () => (await browser.send('Extensions.getExtensions')).extensions
    .find(item => item.id === extension.id)?.enabled).toBe(true);
  await browser.detach();
}
