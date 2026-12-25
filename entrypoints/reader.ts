import { ReadingTask } from '../translation/task';
import type { PageCommand, PageStatus } from '../translation/protocol';

export default defineUnlistedScript(() => {
  // Repeated injection in the same isolated world must not add a second listener.
  const scope = globalThis as typeof globalThis & { transhinReady?: boolean };
  if (scope.transhinReady) return;
  scope.transhinReady = true;

  let task: ReadingTask | undefined;
  function restore() {
    task?.restore();
    task = undefined;
  }
  window.addEventListener('pagehide', restore);
  chrome.runtime.onMessage.addListener((message: PageCommand, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return;
    if (message.type === 'start' && !task) {
      const current = new ReadingTask(message.language);
      task = current;
      current.run(message.selection).then(started => {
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
