// Identify only our top-level extension pages. Each service decides which
// operations and fields that page is allowed to access.
export function extensionPage(sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id || (sender.frameId ?? 0) !== 0) return;
  const url = sender.url?.split(/[?#]/)[0];
  if (url === chrome.runtime.getURL('options.html')) return 'options';
  if (url === chrome.runtime.getURL('popup.html')) return 'popup';
}
