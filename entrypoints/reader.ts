import { ReadingTask } from '../translation/task';
import type { PageCommand, PageStatus, TaskAction } from '../translation/protocol';

export default defineUnlistedScript(() => {
  // Repeated injection in the same isolated world must not add a second listener.
  const scope = globalThis as typeof globalThis & { transhinReady?: boolean };
  if (scope.transhinReady) return;
  scope.transhinReady = true;

  let task: ReadingTask | undefined;
  let popup: chrome.runtime.Port | undefined;
  function publish() {
    if (!task || !popup) return;
    try {
      popup.postMessage(task.progress);
    } catch {
      // Closing the popup can disconnect the port before onDisconnect arrives.
      popup = undefined;
    }
  }

  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'progress' || port.sender?.id !== chrome.runtime.id
      || port.sender.url !== chrome.runtime.getURL('popup.html')) return;
    popup = port;
    port.onMessage.addListener((action: TaskAction) => {
      if (action === 'pause') task?.setPaused(true);
      if (action === 'resume') task?.setPaused(false);
      if (action === 'cancel') task?.cancel();
    });
    port.onDisconnect.addListener(() => {
      if (popup === port) popup = undefined;
    });
    publish();
  });

  function restore() {
    task?.restore();
    task = undefined;
  }
  window.addEventListener('pagehide', restore);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) task?.activate();
  });
  chrome.runtime.onMessage.addListener((message: PageCommand | { type: 'activate' }, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === 'activate') {
      task?.activate();
      return;
    }
    if (sender.url !== chrome.runtime.getURL('popup.html')) return;
    if (message.type === 'start' && !task) {
      const current = new ReadingTask(message.language, message.selection, publish);
      task = current;
      current.run().then(started => {
        if (!started && task === current) task = undefined;
        reply({ active: !!task, empty: !started } satisfies PageStatus);
      }, () => {
        if (task === current) restore();
        reply({ active: !!task } satisfies PageStatus);
      });
      return true;
    }
    if (message.type === 'restore') restore();
    reply({ active: !!task } satisfies PageStatus);
  });
});
