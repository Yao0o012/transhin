import { ReadingTask } from '../translation/task';
import { sameSelection, type PageChoice, type PageCommand, type PageStatus } from '../translation/protocol';

export default defineUnlistedScript(() => {
  // Repeated injection in the same isolated world must not add a second listener.
  const scope = globalThis as typeof globalThis & { transhinReady?: boolean };
  if (scope.transhinReady) return;
  scope.transhinReady = true;

  let choice: PageChoice = {};
  let task: ReadingTask | undefined;
  function restore() {
    task?.restore();
    task = undefined;
  }
  window.addEventListener('pagehide', restore);
  chrome.runtime.onMessage.addListener((message: PageCommand, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return;
    if (message.type === 'choose') choice = message.choice;
    if (message.type === 'retranslate' && task && !sameSelection(task.selection, message.selection)) {
      restore();
    }
    if ((message.type === 'start' || message.type === 'retranslate') && !task) {
      const current = new ReadingTask(message.language, message.selection);
      task = current;
      current.run().then(started => {
        if (!started && task === current) task = undefined;
        reply({ choice, active: task?.selection, empty: !started } satisfies PageStatus);
      }, () => {
        if (task === current) restore();
        reply({ choice, active: task?.selection } satisfies PageStatus);
      });
      return true;
    }
    if (message.type === 'restore') restore();
    reply({ choice, active: task?.selection } satisfies PageStatus);
  });
});
