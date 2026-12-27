import { expect, type Extension } from './extension';

export function worker(extension: Extension) {
  return extension.context.serviceWorkers().find(item => item.url().includes(extension.id))!;
}

export async function stopWorker(extension: Extension) {
  const session = await extension.context.newCDPSession(extension.context.pages()[0]!);
  const url = worker(extension).url();
  const stopped = Promise.withResolvers<void>();
  let id = '';
  session.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const version of versions) {
      if (version.scriptURL !== url) continue;
      if (version.runningStatus === 'running') id = version.versionId;
      if (id && id === version.versionId && version.runningStatus === 'stopped') stopped.resolve();
    }
  });
  try {
    await session.send('ServiceWorker.enable');
    await expect.poll(() => id).not.toBe('');
    await session.send('ServiceWorker.stopWorker', { versionId: id });
    await stopped.promise;
  } finally {
    await session.detach();
  }
}

// Hold only the browser's reply to the first permission check after a
// reservation. No production scheduling or translation code is replaced.
export async function delayPermission(extension: Extension) {
  const worker = extension.context.serviceWorkers().find(worker => worker.url().includes(extension.id))!;
  const release = await worker.evaluateHandle(() => {
    const permit = Promise.withResolvers<void>();
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    chrome.permissions.contains = (async (permissions: chrome.permissions.Permissions) => {
      const permitted = await contains(permissions);
      const { usageReservations } = await chrome.storage.session.get<{ usageReservations?: unknown[] }>('usageReservations');
      if (usageReservations?.length) {
        chrome.permissions.contains = contains;
        await permit.promise;
      }
      return permitted;
    }) as typeof chrome.permissions.contains;
    return permit.resolve;
  });
  return () => release.evaluate(resume => resume());
}
