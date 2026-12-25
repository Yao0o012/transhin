import { sameModel, type ModelRef, type QueryError } from '../models/profile';

export type Selection = {
  model: ModelRef;
  target: string;
};
export function sameSelection(current: Selection, next: Selection) {
  return current.target === next.target && sameModel(current.model, next.model);
}

export type Paragraph = { id: string; text: string };
export type TranslationRequest = Selection & { paragraphs: Paragraph[] };
export type TranslationReply =
  | { translations: Paragraph[] }
  | { error: QueryError | 'changed'; retryAt?: number }
  | { waitUntil: number }
  | { inactive: true };

export type InterfaceLanguage = 'en' | 'zh-CN';
export type DocumentAddress = { tabId: number; documentId: string };
export type PageChoice = { profileId?: string; target?: string };
export type PageCommand =
  | { type: 'start' | 'retranslate'; selection: Selection; language: InterfaceLanguage }
  | { type: 'choose'; choice: PageChoice }
  | { type: 'status' | 'restore' };
export type PageStatus = { active?: Selection; choice: PageChoice; empty?: boolean };

export type TaskAction = 'pause' | 'resume' | 'cancel';
export type TaskProgress = {
  phase: 'running' | 'paused' | 'finished' | 'cancelled';
  waiting: boolean;
  issue?: { code: 'auth' | 'quota' | 'permission' | 'changed'; modelId: string };
  total: number;
  skipped: number;
  completed: number;
  failed: number;
  pending: number;
};
