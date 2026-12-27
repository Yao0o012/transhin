import type { LimitBlock } from '../usage/limits';
import { promptRef, samePrompt, type PromptChoices, type PromptRef } from '../prompts/catalog';
import type { BatchLimits } from './batch';
import type { InlineFormat } from './formats';
import type { TranslationStyle } from './styles';
import { sameModel, type ModelRef, type QueryError } from '../models/profile';

export type Selection = {
  model: ModelRef;
  target: string;
  glossaryRevision: string;
};
export function sameSelection(current: Selection, next: Selection) {
  return current.target === next.target && current.glossaryRevision === next.glossaryRevision
    && sameModel(current.model, next.model);
}

export type PageSelection = Selection & { style: TranslationStyle; prompt?: PromptRef };
export function samePageSelection(current: PageSelection, next: PageSelection) {
  return current.style === next.style && samePrompt(current.prompt, next.prompt) && sameSelection(current, next);
}

export type Paragraph = { id: string; text: string; formats?: InlineFormat[] };
export type TranslationRequest = PageSelection & {
  manual?: boolean;
  // A quota pause permits local delivery, never a slot or a model call.
  localOnly?: boolean;
  // Batch-local group numbers already checked with the same exact context.
  missedGroups?: number[];
  paragraphs: (Paragraph & { breaks?: number[]; group?: number; literalDigest?: string })[];
};
// The port is unique to this request and the originating document.
export type DispatchVerification = { verify: true; limits?: BatchLimits; provisional?: true };
export type DispatchCheck = DispatchVerification | { waiting: boolean } | { queried: string[] };
// Several live positions can display the same accepted item.
export type Receipt = { accepted: string[]; paragraphs?: number };
export type TranslationReply =
  | { withdrawn: true }
  | { localMiss: true }
  | { limit: LimitBlock | { storage: true } }
  | { translations: Paragraph[]; localIds?: string[]; cacheHit?: true }
  | { result: string; cacheHit?: true }
  | { error: QueryError | 'rules' | 'interrupted'; retryAt?: number }
  | { waitUntil: number }
  | { inactive: true };

export type InterfaceLanguage = 'en' | 'zh-CN';
export type DocumentAddress = { tabId: number; documentId: string };
export type PageChoice = {
  profileId?: string;
  target?: string;
  style?: TranslationStyle;
  // Omitted choices follow global defaults. An explicit null disables the prompt.
  promptId?: string | null;
};

export function pageRules(choice: PageChoice, defaultStyle: TranslationStyle, prompts: PromptChoices) {
  const { promptId } = choice;
  const selected = promptId === undefined ? prompts.prompt : prompts.choices.find(item => item.id === promptId);
  if (promptId != null && !selected) return;
  return { style: choice.style ?? defaultStyle, prompt: promptRef(selected) };
}

export type PageCommand =
  | { type: 'status' }
  | { type: 'translate-selection'; articleId: number; menuText?: string }
  | { type: 'start' | 'retranslate'; articleId: number; selection: PageSelection; language: InterfaceLanguage }
  | { type: 'choose'; articleId: number; choice: PageChoice }
  | { type: 'restore'; articleId: number };
export type PageStatus = {
  articleId: number;
  // Revocation expires old commands, but the same article keeps its budget.
  usageArticleId?: number;
  active?: PageSelection;
  choice: PageChoice;
  refused?: 'changed' | 'page' | 'permission';
};

export function progressChannel(articleId: number) {
  return `progress:${articleId}`;
}

export type TaskAction = 'pause' | 'resume' | 'cancel';
export type TaskProgress = {
  phase: 'running' | 'paused' | 'cancelled';
  limit?: LimitBlock | { storage: true };
  waiting: boolean;
  waitingForSettlement: boolean;
  stabilizing: boolean;
  issue?: { code: 'auth' | 'quota' | 'permission' | 'changed' | 'rules'; model: ModelRef };
  total: number;
  skipped: number;
  completed: number;
  failed: number;
  pending: number;
};
