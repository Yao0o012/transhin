// Share deadlines across tabs and worker restarts without persisting text or credentials.
type Restriction = { waitUntil: number };

export async function restriction(id: string) {
  const key = 'restriction:' + id;
  const block = (await chrome.storage.session.get<Record<string, Restriction>>(key))[key];
  if (block && block.waitUntil > Date.now()) return block;
}

export async function defer(id: string, waitUntil: number) {
  const block = await restriction(id);
  if (block && block.waitUntil >= waitUntil) return;
  await chrome.storage.session.set({ ['restriction:' + id]: { waitUntil } });
}
