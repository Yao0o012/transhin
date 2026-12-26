export const defaultBatchLimits = { batchParagraphs: 10, batchCodePoints: 2000 };
export type BatchLimits = typeof defaultBatchLimits;

export function validBatchLimit(key: keyof BatchLimits, value: number) {
  return Number.isInteger(value) && value >= 1 && value <= defaultBatchLimits[key];
}

export async function loadBatchLimits(): Promise<BatchLimits> {
  const saved = await chrome.storage.local.get<BatchLimits>(defaultBatchLimits);
  return {
    batchParagraphs: validBatchLimit('batchParagraphs', saved.batchParagraphs)
      ? saved.batchParagraphs : defaultBatchLimits.batchParagraphs,
    batchCodePoints: validBatchLimit('batchCodePoints', saved.batchCodePoints)
      ? saved.batchCodePoints : defaultBatchLimits.batchCodePoints,
  };
}
