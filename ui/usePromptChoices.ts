import { useEffect, useState } from 'react';
import type { PromptChoices } from '../prompts/catalog';

export function usePromptChoices() {
  const [choices, setChoices] = useState<PromptChoices | null>();
  useEffect(() => {
    let version = 0;
    async function refresh() {
      const read = ++version;
      const summary = await chrome.runtime.sendMessage({ type: 'prompt.summary', includeChoices: true }).catch(() => null);
      if (read === version) setChoices(summary ?? null);
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>) {
      if (changes.promptCatalog) void refresh();
    }
    chrome.storage.local.onChanged.addListener(changed);
    void refresh();
    return () => chrome.storage.local.onChanged.removeListener(changed);
  }, []);
  return choices;
}
