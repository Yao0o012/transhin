export const maxConcurrency = 8;
export const defaultConcurrency = { cloud: 3, local: 1 };
export type Concurrency = typeof defaultConcurrency;

export function validConcurrency(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= maxConcurrency;
}

export async function loadConcurrency(): Promise<Concurrency> {
  const { cloudConcurrency, localConcurrency } = await chrome.storage.local.get({
    cloudConcurrency: defaultConcurrency.cloud, localConcurrency: defaultConcurrency.local,
  });
  return {
    cloud: validConcurrency(cloudConcurrency) ? cloudConcurrency : defaultConcurrency.cloud,
    local: validConcurrency(localConcurrency) ? localConcurrency : defaultConcurrency.local,
  };
}
