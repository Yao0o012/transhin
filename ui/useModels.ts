import { useEffect, useState } from 'react';
import { requestCatalog, type Catalog } from '../models/profile';

export function useModels({ live = false } = {}) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let version = 0;
    async function refresh() {
      const read = ++version;
      const value = await requestCatalog({ type: 'model.read' });
      if (read !== version) return;
      setCatalog(value);
      setError(!value);
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>) {
      if (changes.models) void refresh();
    }
    if (live) chrome.storage.local.onChanged.addListener(changed);
    void refresh();
    return () => {
      if (live) chrome.storage.local.onChanged.removeListener(changed);
    };
  }, [live]);
  return { catalog, setCatalog, error };
}
