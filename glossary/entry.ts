// A null target means “keep the original” in every language.
export type Term = { source: string } & (
  | { target: string; translation: string }
  | { target: null; translation: null }
);
export type TermRef = { id: string; revision: number };
export type GlossaryEntry = Term & TermRef;

export type GlossaryRequest =
  | { type: 'glossary.read' }
  | { type: 'glossary.delete'; previous: TermRef }
  | { type: 'glossary.save'; term: Term; previous?: TermRef };

export type GlossarySummary = { count: number; revision: string };
export type GlossaryReply = { entries: GlossaryEntry[]; error?: 'duplicate' | 'stale' };

export function normalizeTerm(text: string) {
  return text.trim().replace(/\s+/g, ' ').normalize('NFC');
}

export function duplicateTerm(entries: GlossaryEntry[], term: Term, previous?: TermRef) {
  const source = normalizeTerm(term.source);
  const target = term.target?.trim() ?? null;
  return entries.find(entry => entry.id !== previous?.id && entry.source === source
    && (entry.target === null || target === null || entry.target === target));
}
