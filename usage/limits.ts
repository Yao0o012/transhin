import type { Tokens, UsageTotals } from './tokens';

export const defaultTokenLimits = {
  limitPage: true,
  pageTokenLimit: 50_000,
  limitDay: true,
  dailyTokenLimit: 200_000,
};

export type TokenLimits = typeof defaultTokenLimits;

function positiveLimit(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

// Chrome applies the defaults only to missing fields. Preserve present but
// invalid values as empty fields so Settings can repair them explicitly.
export async function loadTokenDraft() {
  const raw = await chrome.storage.local.get<TokenLimits>(defaultTokenLimits);
  return {
    limitPage: typeof raw.limitPage === 'boolean' ? raw.limitPage : null,
    pageTokenLimit: positiveLimit(raw.pageTokenLimit),
    limitDay: typeof raw.limitDay === 'boolean' ? raw.limitDay : null,
    dailyTokenLimit: positiveLimit(raw.dailyTokenLimit),
  };
}

export async function loadTokenLimits(forPage: boolean): Promise<TokenLimits> {
  const { limitDay, dailyTokenLimit, limitPage, pageTokenLimit } = await loadTokenDraft();
  if (limitDay === null || dailyTokenLimit === null || (forPage && (limitPage === null || pageTokenLimit === null))) {
    throw new Error('Invalid token limits');
  }
  return {
    limitDay, dailyTokenLimit,
    limitPage: limitPage ?? defaultTokenLimits.limitPage,
    pageTokenLimit: pageTokenLimit ?? defaultTokenLimits.pageTokenLimit,
  };
}

export type ScopeUsage = UsageTotals & { reserved: number };
export type LimitBlock = { required: number; page: boolean; today: boolean; temporary?: true };

export function usedTokens({ input, output, unsplit }: Tokens) {
  return (input ?? 0) + (output ?? 0) + (unsplit ?? 0);
}

export function availableTokens(limit: number, usage: ScopeUsage) {
  return Math.max(0, limit - usedTokens(usage) - usage.reserved);
}

export function checkTokenLimits(
  limits: TokenLimits,
  usage: { page?: ScopeUsage; today: ScopeUsage },
  required: number,
): LimitBlock | undefined {
  const page = !!usage.page && limits.limitPage && required > availableTokens(limits.pageTokenLimit, usage.page);
  const today = limits.limitDay && required > availableTokens(limits.dailyTokenLimit, usage.today);
  if (!page && !today) return;
  const block = { page, today, required };
  if (page && usage.page && required > limits.pageTokenLimit - usedTokens(usage.page)) return block;
  if (today && required > limits.dailyTokenLimit - usedTokens(usage.today)) return block;
  return { ...block, temporary: true };
}
