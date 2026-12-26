import { useEffect, useRef, useState } from 'react';

export function focusAlert(element: HTMLElement | null) {
  element?.focus();
}

export function useEditorFocus(editing: boolean, busy: boolean, error?: { field?: string }) {
  const form = useRef<HTMLFormElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!error?.field) return;
    const input = form.current?.elements.namedItem(error.field);
    if (input instanceof HTMLElement) input.focus();
  }, [error]);
  useEffect(() => {
    if (!editing && !busy) add.current?.focus();
  }, [editing, busy]);
  return { form, add };
}

// Full catalogs are for settings only. Listen before the first read so a
// late reply cannot undo a newer change from a different settings window.
export function useCatalog<T>(key: 'glossary' | 'promptCatalog', load: () => Promise<T | null>, empty: T) {
  const [catalog, setCatalog] = useState<T | null>();
  useEffect(() => {
    let pending = true;
    function changed(changes: Record<string, chrome.storage.StorageChange>) {
      const change = changes[key];
      if (!change) return;
      pending = false;
      setCatalog((change.newValue ?? empty) as T);
    }
    chrome.storage.local.onChanged.addListener(changed);
    void load().then(result => {
      if (pending) setCatalog(result);
    });
    return () => {
      pending = false;
      chrome.storage.local.onChanged.removeListener(changed);
    };
  }, [key, load, empty]);
  return catalog;
}
