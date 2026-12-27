import { afterEach, expect, test, vi } from 'vitest';
import { isReader } from './service';

afterEach(() => vi.unstubAllGlobals());

test('D42 · only the same extension and top-level document origin can initiate a translation', () => {
  vi.stubGlobal('chrome', { runtime: { id: 'transhin' } });
  const page = {
    id: 'transhin', frameId: 0, documentId: 'document', origin: 'https://reader.test',
    url: 'https://reader.test/story', tab: { id: 1, url: 'https://reader.test/story#section' } as chrome.tabs.Tab,
  };
  expect(isReader(page)).toBe(true);
  expect(isReader({ ...page, id: 'another' })).toBe(false);
  expect(isReader({ ...page, frameId: 2 })).toBe(false);
  expect(isReader({ ...page, documentId: undefined })).toBe(false);
  expect(isReader({ ...page, origin: 'https://other.test' })).toBe(false);
  expect(isReader({ ...page, tab: { ...page.tab, url: 'https://reader.test:8443/story' } })).toBe(false);
});
