import { expect, test } from 'vitest';
import { resolveRules } from './rules';

test('a restarted worker rejects obsolete references even if the glossary is empty again', () => {
  const previous = { target: 'English', glossaryRevision: '0:0' };
  const saved = {
    glossary: [],
    glossaryRevisions: [
      { target: 'Japanese', version: 3 },
      { target: 'English', version: 2 },
    ],
  };
  expect(resolveRules(previous, saved)).toBeUndefined();
  expect(resolveRules({ ...previous, target: 'Polish' }, saved)).toEqual({ terms: [] });
  expect(resolveRules({ ...previous, glossaryRevision: '0:2' }, saved)).toEqual({ terms: [] });
  expect(resolveRules({ ...previous, glossaryRevision: '0:2' },
    { ...saved, glossaryRevisions: [...saved.glossaryRevisions, { target: null, version: 1 }] })).toBeUndefined();
});

test('saved prompt references follow renames, never replacement text or a different default', () => {
  const prompt = { id: 'A', revision: 3, version: 4, name: 'Renamed', body: 'Use simple terms.' };
  const other = { ...prompt, id: 'B', name: 'Default', body: 'Use precise terms.' };
  const saved = { promptCatalog: { prompts: [prompt, other], defaultId: other.id } };
  const choice = { target: 'Polish', glossaryRevision: '0:0' };
  const ref = { id: 'A', revision: 3 };
  expect(resolveRules({ ...choice, prompt: ref }, saved)).toEqual({ terms: [], prompt: 'Use simple terms.' });
  expect(resolveRules(choice, saved)).toEqual({ terms: [] });
  expect(resolveRules({ ...choice, prompt: { ...ref, revision: 2 } }, saved)).toBeUndefined();
  expect(resolveRules({ ...choice, prompt: ref }, { promptCatalog: { prompts: [other], defaultId: other.id } })).toBeUndefined();
});
