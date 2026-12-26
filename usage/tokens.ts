export type Tokens = { input?: number; output?: number; unsplit?: number };

function valid(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && Number.isSafeInteger(value);
}

export function reportedTokens(usage: unknown): Tokens | undefined {
  if (!usage || typeof usage !== 'object') return;
  const { prompt_tokens: input, completion_tokens: output, total_tokens: total } = usage as Record<string, unknown>;
  if (valid(input) && valid(output)) return valid(input + output) ? { input, output } : undefined;
  if (!valid(total)) return;
  if (valid(input)) return total >= input ? { input, output: total - input } : undefined;
  if (valid(output)) return total >= output ? { input: total - output, output } : undefined;
  return { unsplit: total };
}
