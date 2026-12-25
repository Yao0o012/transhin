import type { Profile, QueryError } from '../models/profile';

export type Selection = {
  model: Pick<Profile, 'id' | 'baseUrl' | 'modelId'>;
  target: string;
};
export type Paragraph = { id: string; text: string };
export type TranslationRequest = Selection & { paragraphs: Paragraph[] };
export type TranslationReply = { translations: Paragraph[] } | { error: QueryError };

export type PageCommand =
  | { type: 'start'; selection: Selection }
  | { type: 'status' | 'restore' };
export type PageStatus = { active: boolean; empty?: boolean };
