import { expect, test, type Extension } from './extension';
import { mockTranslations, serial } from './reading';
import { selectionArticle } from './selection';

// Hold only the browser's reply to the first permission check after a
// reservation. No production scheduling or translation code is replaced.
async function delayPermission(extension: Extension) {
  const worker = extension.context.serviceWorkers().find(worker => worker.url().includes(extension.id))!;
  const release = await worker.evaluateHandle(() => {
    const permit = Promise.withResolvers<void>();
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    chrome.permissions.contains = (async (permissions: chrome.permissions.Permissions) => {
      const permitted = await contains(permissions);
      const { usageReservations } = await chrome.storage.session.get<{ usageReservations?: unknown[] }>('usageReservations');
      if (usageReservations?.length) {
        chrome.permissions.contains = contains;
        await permit.promise;
      }
      return permitted;
    }) as typeof chrome.permissions.contains;
    return permit.resolve;
  });
  return () => release.evaluate(resume => resume());
}

test('D19/D42 · changing batch limits during the final permission check withdraws the old reservation', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>One.</p><p>Two.</p>', serial.model);
  const batches: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    batches.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + text }));
  }, serial.model);
  const allow = await delayPermission(extension);
  const panel = await extension.openPopup(article);
  const page = panel.getByRole('region', { name: 'This page', exact: true });
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  try {
    await expect(page).toContainText(/Reserved [1-9]/);
    expect(batches).toEqual([]);
    await panel.evaluate(() => chrome.storage.local.set({ batchParagraphs: 1 }));
  } finally {
    await allow();
  }
  await expect(article.locator('p')).toHaveText(['One.译One.', 'Two.译Two.']);
  expect(batches).toEqual([['One.'], ['Two.']]);
  await expect(page).toContainText('Reserved 0');
  await expect(page).toContainText('Model requests 2');
});

test('D22/D27 · pausing releases unconfirmed work immediately and resuming only sends stable versions', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Old draft.</p>', serial.model);
  const batches: string[][] = [];
  serial.mockTranslations(extension, ({ paragraphs }) => {
    batches.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + text }));
  });
  const allow = await delayPermission(extension);
  const panel = await extension.openPopup(article);
  const page = panel.getByRole('region', { name: 'This page', exact: true });
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  try {
    await expect(page).toContainText(/Reserved [1-9]/);
    await panel.getByRole('button', { name: 'Pause' }).click();
    await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
    await expect(page).toContainText('Reserved 0');
    await article.locator('p').evaluate(p => { p.textContent = 'Final draft.'; });
    await expect(panel.getByText('1 skipped')).toBeVisible();
    await expect(panel.getByText('1 pending')).toBeVisible();
    expect(batches).toEqual([]);
    await panel.getByRole('button', { name: 'Resume' }).click();
    await expect(article.locator('p')).toHaveText('Final draft.译Final draft.');
  } finally {
    await allow();
  }
  await expect(page).toContainText('Model requests 1');
  await expect(panel.getByText('2 / 2')).toBeVisible();
  expect(batches).toEqual([['Final draft.']]);
});

test('D22/D42 · switching tabs before confirmation returns the slot and the old page waits until reactivated', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Watching.</p>', serial.model);
  const batches: string[][] = [];
  serial.mockTranslations(extension, ({ paragraphs }) => {
    batches.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + text }));
  });
  const allow = await delayPermission(extension);
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  try {
    await expect(panel.getByRole('region', { name: 'This page', exact: true })).toContainText(/Reserved [1-9]/);
    await panel.close();
    const worker = extension.context.serviceWorkers().find(worker => worker.url().includes(extension.id))!;
    const [other, tabId] = await Promise.all([
      extension.context.waitForEvent('page'),
      worker.evaluate(async url => {
        const tab = (await chrome.tabs.query({ active: true })).find(tab => tab.url === url)!;
        await chrome.tabs.create({ active: true, windowId: tab.windowId, url: chrome.runtime.getURL('options.html#usage') });
        return tab.id!;
      }, article.url()),
    ]);
    await expect.poll(() => worker.evaluate(async id => (await chrome.tabs.get(id)).active, tabId)).toBe(false);
    await expect(other.getByRole('region', { name: 'Today', exact: true })).toContainText('Reserved 0');
    expect(batches).toEqual([]);
    await article.bringToFront();
    await expect(article.locator('p')).toHaveText('Watching.译Watching.');
  } finally {
    await allow();
  }
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('1 completed')).toBeVisible();
  expect(batches).toEqual([['Watching.']]);
});

test('D18/D42 · stable neighbours can proceed when a queued paragraph disappears during permission checks', async ({ extension }) => {
  const article = await selectionArticle(extension, '<style></style><p>Start.</p><p id="old">Obsolete.</p><p>End.</p>', serial.model);
  const batches: string[][] = [];
  serial.mockTranslations(extension, ({ paragraphs }) => {
    batches.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + text }));
  });
  const allow = await delayPermission(extension);
  const panel = await extension.openPopup(article);
  const page = panel.getByRole('region', { name: 'This page', exact: true });
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  try {
    await expect(page).toContainText(/Reserved [1-9]/);
    await article.evaluate(() => document.querySelector('style')!.sheet!.insertRule('#old {display:none}'));
    await expect(panel.getByText('1 skipped')).toBeVisible();
    await expect(panel.getByText('2 completed')).toBeVisible();
    await expect(page).toContainText('Reserved 0');
  } finally {
    await allow();
  }
  await expect(article.locator('p')).toHaveText(['Start.译Start.', 'Obsolete.', 'End.译End.']);
  expect(batches).toEqual([['Start.'], ['End.']]);
});

test('D19/D42 · even an immediately available slot checks the current batch before reserving tokens', async ({ extension }) => {
  const article = await selectionArticle(extension, '<main></main>', serial.model);
  const batches: string[][] = [];
  serial.mockTranslations(extension, ({ paragraphs }) => {
    batches.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByText('Waiting for new text')).toBeVisible();
  // Change settings during the first model access check for the new text,
  // before the slot is assigned. Observe real reservations in this profile.
  const worker = extension.context.serviceWorkers().find(worker => worker.url().includes(extension.id))!;
  const reserved = await worker.evaluateHandle(() => {
    const ids = new Set<string>();
    chrome.storage.session.onChanged.addListener(({ usageReservations }) => {
      const pending = usageReservations?.newValue as { id: string }[] | undefined;
      for (const item of pending ?? []) ids.add(item.id);
    });
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    chrome.permissions.contains = (async (permissions: chrome.permissions.Permissions) => {
      chrome.permissions.contains = contains;
      const permitted = await contains(permissions);
      await chrome.storage.local.set({ batchParagraphs: 1 });
      return permitted;
    }) as typeof chrome.permissions.contains;
    return ids;
  });
  await article.locator('main').evaluate(main => { main.innerHTML = '<p>First.</p><p>Second.</p>'; });
  await expect(panel.getByText('2 completed')).toBeVisible();
  expect(batches).toEqual([['First.'], ['Second.']]);
  expect(await reserved.evaluate(ids => ids.size)).toBe(2);
});
