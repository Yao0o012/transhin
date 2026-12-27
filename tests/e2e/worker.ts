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
