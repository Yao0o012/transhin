import type { Profile, QueryError } from '../models/profile';

export type Selection = {
  model: Pick<Profile, 'id' | 'baseUrl' | 'modelId'>;
  target: string;
};
export type Paragraph = { id: string; text: string };
export type TranslationRequest = Selection & { paragraphs: Paragraph[] };
export type TranslationReply =
  | { translations: Paragraph[] }
  | { error: QueryError; retryAt?: number }
  | { waitUntil: number }
  | { inactive: true };

export type InterfaceLanguage = 'en' | 'zh-CN';
export type PageCommand =
  | { type: 'start'; selection: Selection; language: InterfaceLanguage }
  | { type: 'status' | 'restore' };
export type PageStatus = { active: boolean; empty?: boolean };

export type TaskAction = 'pause' | 'resume' | 'cancel';
export type TaskProgress = {
  phase: 'running' | 'paused' | 'finished' | 'cancelled';
  waiting: boolean;
  issue?: { code: 'auth' | 'quota' | 'permission'; modelId: string };
  completed: number;
  failed: number;
  pending: number;
};
