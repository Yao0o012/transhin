import type { DocumentAddress, PageCommand, PageStatus } from './protocol';

export function send({ tabId, documentId }: DocumentAddress, command: PageCommand): Promise<PageStatus> {
  return chrome.tabs.sendMessage(tabId, command, { documentId });
}

// Bind the invocation to the initiating top-level document before installing the reader.
export async function connectReader(tab: chrome.tabs.Tab | undefined) {
  const url = tab?.url;
  if (tab?.id == null || !tab.active || !url || !/^https?:\/\//.test(url)
    || new URL(url).hostname === 'chromewebstore.google.com') throw new Error('Cannot access page');
  const tabId = tab.id;
  const invoked = Date.now();
  // A native command can arrive before a new Incognito window has applied
  // activeTab. Ask Chrome for that same tab before probing its document.
  const granted = await chrome.tabs.get(tabId);
  if (!granted.active || granted.windowId !== tab.windowId || granted.url !== url) throw new Error('Page changed');
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId }, injectImmediately: true,
    func: (expected: string, invoked: number) =>
      location.href === expected && Math.floor(performance.timeOrigin) <= invoked,
    args: [url, invoked],
  });
  if (!frame?.result || !frame.documentId) throw new Error('Document changed');
  const address = { tabId, documentId: frame.documentId };
  await chrome.scripting.executeScript({ target: { tabId, documentIds: [frame.documentId] }, files: ['reader.js'] });
  const status = await send(address, { type: 'status' });
  const current = await chrome.tabs.get(tabId);
  if (!current.active || current.url !== url) throw new Error('Page changed');
  return { address, status };
}
