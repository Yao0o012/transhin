import type { Tokens, UsageTotals } from './tokens';

export const defaultTokenLimits = {
  limitPage: true,
  pageTokenLimit: 50_000,
  limitDay: true,
  dailyTokenLimit: 200_000,
};

export type TokenLimits = typeof defaultTokenLimits;

export function loadTokenLimits() {
  return chrome.storage.local.get<TokenLimits>(defaultTokenLimits);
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
