import type { Profile, QueryError } from '../models/profile';

export type Selection = {
  model: Pick<Profile, 'id' | 'baseUrl' | 'modelId'>;
  target: string;
};
export function sameSelection(current: Selection, next: Selection) {
  return current.target === next.target && current.model.id === next.model.id
    && current.model.baseUrl === next.model.baseUrl && current.model.modelId === next.model.modelId;
}

export type Paragraph = { id: string; text: string };
export type TranslationRequest = Selection & { paragraphs: Paragraph[] };
export type TranslationReply =
  | { translations: Paragraph[] }
  | { error: QueryError; retryAt?: number }
  | { waitUntil: number }
  | { inactive: true };

export type InterfaceLanguage = 'en' | 'zh-CN';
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
  issue?: { code: 'auth' | 'quota' | 'permission'; modelId: string };
  completed: number;
  failed: number;
  pending: number;
};
