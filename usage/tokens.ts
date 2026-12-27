export type Tokens = {
  input?: number;
  output?: number;
  unsplit?: number;
  // Subtotals already included in input and output.
  estimatedInput?: number;
  estimatedOutput?: number;
  projectedOutput?: boolean;
};

export type UsageTotals = Tokens & {
  overflow?: true;
  calls?: number;
  pages?: number;
  paragraphs?: number;
  queries?: number;
  hits?: number;
  selections?: number;
  samples?: number;
  projectedCalls?: number;
  splitCalls?: number;
};

function estimate(text: string) {
  return Math.ceil(new TextEncoder().encode(text).byteLength / 3);
}

export function estimateTokens(messages: readonly { role: string; content: string }[]) {
  const input = estimate(JSON.stringify(messages));
  return { input, output: input };
}

function valid(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && Number.isSafeInteger(value);
}

function serviceFields(usage: unknown) {
  if (!usage || typeof usage !== 'object') return {};
  const { prompt_tokens: input, completion_tokens: output, total_tokens: total } = usage as Record<string, unknown>;
  return { input, output, total };
}

export function reportedTokens(usage: unknown): Tokens | undefined {
  const { input, output, total } = serviceFields(usage);
  if (valid(input) && valid(output)) return valid(input + output) ? { input, output } : undefined;
  if (!valid(total)) return;
  if (valid(input)) return total >= input ? { input, output: total - input } : undefined;
  if (valid(output)) return total >= output ? { input: total - output, output } : undefined;
  return { unsplit: total };
}

export function settleTokens(usage: unknown, projection: ReturnType<typeof estimateTokens>, content?: unknown): Tokens {
  const reported = reportedTokens(usage);
  if (reported) return reported;
  const fields = serviceFields(usage);
  const input = projection.input;
  if (valid(fields.output) && !valid(fields.input) && valid(input + fields.output)) {
    return { input, output: fields.output, estimatedInput: input };
  }
  const received = typeof content === 'string' && content.trim().length > 0;
  const output = received ? estimate(content) : projection.output;
  const result: Tokens = { output, estimatedOutput: output };
  if (!received) result.projectedOutput = true;
  if (valid(fields.input) && !valid(fields.output) && valid(fields.input + output)) {
    return { ...result, input: fields.input };
  }
  return { ...result, input, estimatedInput: input };
}
