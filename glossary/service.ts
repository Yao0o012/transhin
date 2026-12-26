import { duplicateTerm, normalizeTerm, type GlossaryEntry, type GlossaryReply, type GlossaryRequest, type Term } from './entry';

export async function loadGlossary() {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const { glossary } = await chrome.storage.local.get<{ glossary?: GlossaryEntry[] }>('glossary');
  return glossary ?? [];
}

function validate(term: Term): Term | undefined {
  const source = normalizeTerm(term.source);
  if (!source) return;
  if (term.target === null && term.translation === null) return { source, target: null, translation: null };
  const target = term.target?.trim();
  const translation = term.translation?.trim();
  if (target && target.length <= 80 && translation) return { source, target, translation };
}

export async function handleGlossary(message: GlossaryRequest | { type: 'glossary.count'; target: string },
  sender: chrome.runtime.MessageSender): Promise<GlossaryReply | number | undefined> {
  if (sender.id !== chrome.runtime.id || (sender.frameId ?? 0) !== 0) return;
  const page = sender.url?.split(/[?#]/)[0];
  if (message.type === 'glossary.count') {
    if (page !== chrome.runtime.getURL('popup.html') && page !== chrome.runtime.getURL('options.html')) return;
    return (await loadGlossary()).filter(entry => entry.target === null || entry.target === message.target).length;
  }
  if (page !== chrome.runtime.getURL('options.html')) return;
  if (message.type === 'glossary.read') return { entries: await loadGlossary() };
  if (message.type !== 'glossary.save' && message.type !== 'glossary.delete') return;
  return navigator.locks.request('glossary', async (): Promise<GlossaryReply | undefined> => {
    const entries = await loadGlossary();
    const { previous } = message;
    const index = entries.findIndex(item => item.id === previous?.id);
    const current = entries[index];
    if (previous !== undefined && (!current || current.revision !== previous.revision)) {
      return { entries, error: 'stale' };
    }
    if (message.type === 'glossary.delete') {
      if (!current) return;
      entries.splice(index, 1);
      await chrome.storage.local.set({ glossary: entries });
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
    await chrome.storage.local.set({ glossary: entries });
    return { entries };
  });
}
