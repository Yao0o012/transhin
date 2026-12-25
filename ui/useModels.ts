import { useEffect, useState } from 'react';
import { requestCatalog, type Catalog } from '../models/profile';

export function useModels() {
  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState(false);
  useEffect(() => {
    requestCatalog({ type: 'model.read' }).then(value => {
      if (value) setCatalog(value);
      else setError(true);
    });
  }, []);
  return { catalog, setCatalog, error };
}
