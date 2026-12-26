import { useEffect, useState } from 'react';
import type { GlossarySummary } from '../glossary/entry';
import type { PromptChoices } from '../prompts/catalog';

type Summaries = { glossary: GlossarySummary; promptCatalog: PromptChoices };

function useSummary<K extends keyof Summaries>(key: K, target?: string) {
  const [saved, setSaved] = useState<{ target?: string; summary: Summaries[K] | null }>();
  useEffect(() => {
    let version = 0;
    const message = key === 'glossary'
      ? { type: 'glossary.summary', target }
      : { type: 'prompt.summary', includeChoices: true };
    async function refresh() {
      const read = ++version;
      const summary = await chrome.runtime.sendMessage(message).catch(() => null);
      if (read === version) setSaved({ target, summary: summary ?? null });
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>) {
      if (changes[key]) void refresh();
    }
    chrome.storage.local.onChanged.addListener(changed);
    void refresh();
    return () => {
      version++;
      chrome.storage.local.onChanged.removeListener(changed);
    };
  }, [key, target]);
  // Never show the previous target's count while its replacement loads.
  return saved && saved.target === target ? saved.summary : undefined;
}

export function usePromptChoices() {
  return useSummary('promptCatalog');
}

export function useGlossarySummary(target: string) {
  return useSummary('glossary', target);
}
