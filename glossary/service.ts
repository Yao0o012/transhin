import { duplicateTerm, normalizeTerm, type GlossarySummary, type GlossaryEntry, type GlossaryReply, type GlossaryRequest, type Term } from './entry';

type Revision = { target: string | null; version: number };
export type SavedGlossary = { glossary?: GlossaryEntry[]; glossaryRevisions?: Revision[] };

async function loadGlossary() {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const { glossary = [], glossaryRevisions = [] } = await chrome.storage.local.get<SavedGlossary>(['glossary', 'glossaryRevisions']);
  return { entries: glossary, revisions: glossaryRevisions };
}

// Keep the counter even after the last entry is deleted. Adding then deleting a
// term must not make a previous task's reference valid again.
async function saveGlossary(entries: GlossaryEntry[], revisions: Revision[], ...targets: Term['target'][]) {
  for (const target of new Set(targets)) {
    const item = revisions.find(revision => revision.target === target);
    if (item) item.version++;
    else revisions.push({ target, version: 1 });
  }
  await chrome.storage.local.set({ glossary: entries, glossaryRevisions: revisions });
}

export async function applicableTerms(target: string) {
  const { entries, revisions } = await loadGlossary();
  return glossaryFor(target, { glossary: entries, glossaryRevisions: revisions });
}

export function glossaryFor(target: string, { glossary: entries = [], glossaryRevisions: revisions = [] }: SavedGlossary) {
  const version = (scope: Term['target']) => revisions.find(item => item.target === scope)?.version ?? 0;
  const terms = entries.filter(entry => entry.target === null || entry.target === target);
  return { terms, revision: version(null) + ':' + version(target) };
}

function validate(term: Term): Term | undefined {
  const source = normalizeTerm(term.source);
  if (!source) return;
  if (term.target === null && term.translation === null) return { source, target: null, translation: null };
  const target = term.target?.trim();
  const translation = term.translation?.trim();
  if (target && target.length <= 80 && translation) return { source, target, translation };
}

export async function handleGlossary(message: GlossaryRequest | { type: 'glossary.summary'; target: string },
  sender: chrome.runtime.MessageSender): Promise<GlossaryReply | GlossarySummary | undefined> {
  if (sender.id !== chrome.runtime.id || (sender.frameId ?? 0) !== 0) return;
  const page = sender.url?.split(/[?#]/)[0];
  if (message.type === 'glossary.summary') {
    if (page !== chrome.runtime.getURL('popup.html') && page !== chrome.runtime.getURL('options.html')) return;
    const { terms, revision } = await applicableTerms(message.target);
    return { count: terms.length, revision };
  }
  if (page !== chrome.runtime.getURL('options.html')) return;
  if (message.type === 'glossary.read') return { entries: (await loadGlossary()).entries };
  if (message.type !== 'glossary.save' && message.type !== 'glossary.delete') return;
  return navigator.locks.request('glossary', async (): Promise<GlossaryReply | undefined> => {
    const { entries, revisions } = await loadGlossary();
    const { previous } = message;
    const index = entries.findIndex(item => item.id === previous?.id);
    const current = entries[index];
    if (previous !== undefined && (!current || current.revision !== previous.revision)) {
      return { entries, error: 'stale' };
    }
    if (message.type === 'glossary.delete') {
      if (!current) return;
      entries.splice(index, 1);
      await saveGlossary(entries, revisions, current.target);
      return { entries };
    }
    const term = validate(message.term);
    if (!term) return;
    if (duplicateTerm(entries, term, current)) return { entries, error: 'duplicate' };
    if (current) {
      if (current.source === term.source && current.target === term.target && current.translation === term.translation) {
        return { entries };
      }
      entries[index] = { ...term, id: current.id, revision: current.revision + 1 };
    } else entries.push({ ...term, id: crypto.randomUUID(), revision: 1 });
    await saveGlossary(entries, revisions, term.target, current ? current.target : term.target);
    return { entries };
  });
}
