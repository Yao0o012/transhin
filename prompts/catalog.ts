export type PromptRef = { id: string; revision: number };
export type PromptDraft = { name: string; body: string };
// Renaming counts as an edit for settings, while tasks depend only on the body.
export type PromptEdit = { id: string; version: number };
export type Prompt = PromptRef & PromptEdit & PromptDraft;
export type PromptCatalog = { prompts: Prompt[]; defaultId?: string };

export type PromptRequest =
  | { type: 'prompt.read' }
  | { type: 'prompt.default'; previous: PromptEdit; defaultId?: string }
  | { type: 'prompt.delete'; previous: PromptEdit; wasDefault: boolean }
  | { type: 'prompt.save'; draft: PromptDraft; previous?: PromptEdit };

export type PromptReply = PromptCatalog & { error?: 'duplicate' | 'stale' };

export function duplicateName(prompts: Prompt[], name: string, previous?: PromptEdit) {
  const normalized = name.trim().normalize('NFC');
  return prompts.some(prompt => prompt.id !== previous?.id && prompt.name === normalized);
}

export type PromptSummary = PromptRef & { name: string };
export type PromptChoices = { prompt?: PromptSummary; choices: PromptSummary[] };

export function promptRef(prompt?: PromptRef): PromptRef | undefined {
  if (prompt) return { id: prompt.id, revision: prompt.revision };
}

export function samePrompt(a?: PromptRef, b?: PromptRef) {
  return a?.id === b?.id && a?.revision === b?.revision;
}
