import { useEffect, useState } from 'react';
import type { PromptDefaults } from '../prompts/catalog';

export function useDefaultPrompt() {
  const [defaults, setDefaults] = useState<PromptDefaults | null>();
  useEffect(() => {
    let version = 0;
    async function refresh() {
      const read = ++version;
      const summary = await chrome.runtime.sendMessage({ type: 'prompt.summary' }).catch(() => null);
      if (read === version) setDefaults(summary ?? null);
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>) {
      if (changes.promptCatalog) void refresh();
    }
    chrome.storage.local.onChanged.addListener(changed);
    void refresh();
    return () => chrome.storage.local.onChanged.removeListener(changed);
  }, []);
  return defaults;
}
