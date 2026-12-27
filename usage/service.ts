import { transportTimeout } from '../models/transport';
import { extensionPage } from '../extension-page';
import type { DocumentAddress, PageStatus } from '../translation/protocol';
import { send } from '../translation/reader';
import { usageCalendar } from './calendar';
import { checkTokenLimits, defaultTokenLimits, loadTokenLimits, usedTokens, type ScopeUsage, type TokenLimits } from './limits';
import { estimateTokens, settleTokens, type UsageTotals } from './tokens';

type Article = DocumentAddress & { articleId: number };
export type Usage = { incognito: boolean; page?: ScopeUsage; today: ScopeUsage; limits: TokenLimits; refreshAt: number; calendar: ReturnType<typeof usageCalendar> };

type Reservation = {
  id: string;
  day: number;
  page?: string;
  incognito: boolean;
  amount: number;
  sent?: true;
  deadline?: number;
  sample?: true;
  slot?: string;
  receipt?: UsageTotals | null;
};

const zero: UsageTotals = {};
const live = new Set<string>();
// Until a numeric receipt can be staged, do not fall back to a timeout
// estimate or let another caller spend that attempt's remaining credit.
const unstaged = new Map<string, { incognito: boolean; receipt: UsageTotals | null }>();
// A worker restart drops all callbacks. Within a worker, closing the last
// private window must also invalidate buffered responses and receipts.
let privateSession = Symbol();

function store(incognito: boolean) {
  return incognito ? chrome.storage.session : chrome.storage.local;
}

// Only a live article needs to remember when it was counted.
type PageUsage = UsageTotals & { pageDay?: number };
type DailyUsage = { day: number; tokens: UsageTotals };
type Journal = DailyUsage & {
  corrected?: string;
  corrections?: Pick<Correction, 'id' | 'day' | 'estimate' | 'actual'>[];
  prior?: DailyUsage[];
  pending?: Pick<Reservation, 'id' | 'day' | 'amount' | 'deadline' | 'sample' | 'slot' | 'receipt'>[];
};

// Absence on first use is valid. A malformed record must never silently
// yield zero credit used, or overwrite the reader's previous totals.
function safeTotals(tokens: UsageTotals) {
  return Number.isSafeInteger(usedTokens(tokens)) && Object.entries(tokens).every(([name, value]) => {
    if (name === 'overflow') return value === true;
    if (name === 'projectedOutput') return typeof value === 'boolean';
    return Number.isSafeInteger(value) && Number(value) >= 0;
  });
}

function checkedTotals(tokens: UsageTotals): UsageTotals {
  if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens) || !safeTotals(tokens)) unavailable();
  return tokens;
}

function checkPending(items: Journal['pending']) {
  if (items === undefined) return;
  if (!Array.isArray(items) || new Set(items.map(item => item.id)).size !== items.length) unavailable();
  for (const item of items) {
    if (item.receipt != null) checkedTotals(item.receipt);
    if (!item.id || typeof item.id !== 'string' || !Number.isSafeInteger(item.day)
      || !Number.isSafeInteger(item.amount) || item.amount <= 0 || item.amount % 2
      || (item.deadline !== undefined && !Number.isSafeInteger(item.deadline))) unavailable();
  }
}

async function readJournal(area: chrome.storage.StorageArea) {
  const { usage } = await area.get<{ usage?: Journal }>('usage');
  if (usage === undefined) return;
  if (!usage || (usage.prior !== undefined && !Array.isArray(usage.prior))) unavailable();
  for (const totals of [usage, ...usage.prior ?? []]) {
    if (!Number.isSafeInteger(totals.day)) unavailable();
    checkedTotals(totals.tokens);
  }
  if (usage.corrections !== undefined) {
    const items = usage.corrections;
    if (!Array.isArray(items) || new Set(items.map(item => item.id)).size !== items.length) unavailable();
    for (const item of items) {
      if (!item.id || typeof item.id !== 'string' || !Number.isSafeInteger(item.day)) unavailable();
      checkedTotals(item.estimate);
      checkedTotals(item.actual);
    }
  }
  checkPending(usage.pending);
  return usage;
}

// Under the usage lock, keep only today's totals and aggregates needed by
// still open calls. A receipt uses its original send date, even after sleep.
async function daily(
  incognito: boolean, pending: Reservation[], report?: DailyUsage,
  { correction, savePending, sessionUpdate }: {
    correction?: Correction; savePending?: boolean; sessionUpdate?: Record<string, unknown>;
  } = {},
) {
  if (incognito) await trackPrivateWindows();
  const area = store(incognito);
  const usage = await readJournal(area);
  const calendar = usageCalendar();
  const days = new Map<number, UsageTotals>();
  if (usage) {
    days.set(usage.day, usage.tokens);
    for (const item of usage.prior ?? []) days.set(item.day, item.tokens);
  }
  if (report) days.set(report.day, add(days.get(report.day) ?? zero, report.tokens, correction?.estimate));
  const tokens = days.get(calendar.day) ?? zero;
  const prior: DailyUsage[] = [];
  for (const [day, totals] of days) {
    if (day !== calendar.day && pending.some(item => item.incognito === incognito && item.day === day)) {
      prior.push({ day, tokens: totals });
    }
  }
  if (savePending || report || (usage && (usage.day !== calendar.day || prior.length !== (usage.prior?.length ?? 0)))) {
    // Commit the daily charge and removal of its reservation in one write.
    // Page identifiers and incognito records never enter local storage.
    const attempts = incognito ? [] : pending.filter(item => !item.incognito)
      .map(({ id, day, amount, deadline, sample, slot }) => ({ id, day, amount, deadline, sample, slot }));
    const next: Journal = { day: calendar.day, tokens, ...(prior.length && { prior }), ...(attempts.length && { pending: attempts }) };
    if (!incognito) {
      // Remove the backup in the same write as the daily adjustment. A
      // committed id leaves only a session update to resume after restart.
      const remaining = usage?.corrections?.filter(item => item.id !== correction?.id);
      if (remaining?.length) next.corrections = remaining;
      if (correction) next.corrected = correction.id;
    }
    if (incognito && sessionUpdate) sessionUpdate.usage = next;
    else await area.set({ usage: next });
  }
  return { tokens, calendar };
}

function usageArticle(address: DocumentAddress, status: PageStatus): Article {
  return { ...address, articleId: status.usageArticleId ?? status.articleId };
}

function key({ tabId, documentId, articleId }: Article) {
  return `usage:${tabId}:${documentId}:${articleId}`;
}

async function pageUsage(article: Article): Promise<PageUsage> {
  const name = key(article);
  const data = await chrome.storage.session.get<Record<string, UsageTotals>>(name);
  return data[name] === undefined ? zero : checkedTotals(data[name]);
}

function add(current: UsageTotals, next: UsageTotals, replace?: UsageTotals) {
  if (current.overflow || (replace && !current.projectedCalls)) return current;
  const result: UsageTotals = { ...current };
  for (const part of ['input', 'output', 'unsplit', 'estimatedInput', 'estimatedOutput', 'calls', 'pages', 'paragraphs', 'queries', 'hits', 'selections', 'samples'] as const) {
    if (next[part] === undefined && replace?.[part] === undefined) continue;
    const total = (result[part] ?? 0) - (replace?.[part] ?? 0) + (next[part] ?? 0);
    if (!total && (part === 'estimatedInput' || part === 'estimatedOutput')) delete result[part];
    else result[part] = total;
  }
  // A total-only correction can remove a split, but zero is a real count
  // when even one other attempt still supplies both fields.
  const split = (current.splitCalls ?? Number(current.input !== undefined))
    + Number(next.input !== undefined) - Number(replace?.input !== undefined);
  if (split) result.splitCalls = split;
  else {
    delete result.splitCalls;
    delete result.input;
    delete result.output;
  }
  const projected = (current.projectedCalls ?? Number(!!current.projectedOutput))
    + Number(!!next.projectedOutput) - Number(!!replace?.projectedOutput);
  if (projected) {
    result.projectedCalls = projected;
    result.projectedOutput = true;
  } else {
    delete result.projectedCalls;
    delete result.projectedOutput;
  }
  // Retain the last safe values, but never use them to admit work again
  // in this article or on this day. A new scope starts independently.
  return safeTotals(result) ? result : { ...current, overflow: true as const };
}

// Track only outstanding renderer checks. A tab or article can disappear
// after a status reply is captured but before its callback gets the lock.
const checking = new Set<Article>();

export async function reportPageUsage(address: DocumentAddress, incognito: boolean, expectedArticle?: number) {
  const session = privateSession;
  const status = await send(address, { type: 'status' });
  if (expectedArticle !== undefined && status.articleId !== expectedArticle) throw new Error('Article changed');
  return async (tokens: UsageTotals, sentDay?: number) => {
    const day = sentDay ?? usageCalendar().day;
    const article = usageArticle(address, status);
    checking.add(article);
    try {
      const active = await send(address, { type: 'status' }).catch(() => undefined);
      await navigator.locks.request('usage', async () => {
        if (incognito && session !== privateSession) return;
        const pending = await reservations();
        const current = checking.has(article) && active && key(usageArticle(address, active)) === key(article);
        const page = current ? await pageUsage(article) : undefined;
        const first = page && sentDay === undefined && (tokens.selections || tokens.paragraphs) && page.pageDay !== day;
        const sessionUpdate = page && { [key(article)]: { ...add(page, tokens), ...(first && { pageDay: day }) } };
        // The original receipt remains part of the day's totals even when
        // that article is no longer open. Never create a new page for it.
        await daily(incognito, pending, { day, tokens: first ? { ...tokens, pages: 1 } : tokens }, { sessionUpdate });
        if (sessionUpdate) await chrome.storage.session.set(sessionUpdate);
      });
    } finally {
      checking.delete(article);
    }
  };
}

// A pending decoder can still replace its estimate. Associate the original
// page with the attempt only in session, never in the numeric backup.
const awaitingReports = new Set<string>();
let recovering = true;

async function projectionPages(): Promise<Record<string, string>> {
  const { usageProjectionPages } = await chrome.storage.session.get<{ usageProjectionPages?: Record<string, string> }>('usageProjectionPages');
  return usageProjectionPages ?? {};
}

async function forgetProjectionPage(id: string) {
  const pages = await projectionPages();
  if (!pages[id]) return;
  delete pages[id];
  if (Object.keys(pages).length) await chrome.storage.session.set({ usageProjectionPages: pages });
  else await chrome.storage.session.remove('usageProjectionPages');
}

async function complete(pending: Reservation[], entry: Reservation, tokens?: UsageTotals, settled = false) {
  const index = pending.findIndex(item => item.id === entry.id);
  if (index >= 0) pending.splice(index, 1);
  const update: Record<string, unknown> = { usageReservations: pending };
  if (!settled) await daily(entry.incognito, pending, tokens && { day: entry.day, tokens }, {
    savePending: !entry.incognito, sessionUpdate: update,
  });
  if (entry.page && tokens) {
    // Never recreate a closed article or wait for a renderer under the lock.
    const page = (await chrome.storage.session.get<Record<string, UsageTotals>>(entry.page))[entry.page];
    if (page) {
      update[entry.page] = add(page, tokens);
      // A previously backed-up correction may still be awaiting staging
      // when a new worker commits an interrupted estimate.
      if (!entry.incognito && tokens.projectedOutput && (awaitingReports.has(entry.id) || corrections.has(entry.id))) {
        update.usageProjectionPages = { ...await projectionPages(), [entry.id]: entry.page };
      }
    }
  }
  await chrome.storage.session.set(update);
}

async function sessionReservations() {
  const { usageReservations } = await chrome.storage.session.get<{ usageReservations?: Reservation[] }>('usageReservations');
  checkPending(usageReservations);
  return usageReservations ?? [];
}

// Stage the numeric result in session before touching the durable total.
// If local storage fails the next worker can still use the service report.
// Once the local id disappears, only the page update remains to be applied.
async function stageReceipt(id: string, receipt: UsageTotals | null) {
  const stored = await sessionReservations();
  const item = stored.find(item => item.id === id);
  if (!item) return;
  item.receipt = receipt;
  await chrome.storage.session.set({ usageReservations: stored });
}

type Correction = Pick<Reservation, 'id' | 'day' | 'page' | 'incognito'> & {
  estimate: UsageTotals;
  actual: UsageTotals;
};

const corrections = new Map<string, Correction>();

async function backUpCorrection({ id, day, actual, estimate, incognito }: Correction) {
  if (incognito) return;
  const usage = await readJournal(chrome.storage.local);
  if (!usage || usage.corrected === id || usage.corrections?.some(item => item.id === id)) return;
  // No document or page reference may enter the durable journal.
  (usage.corrections ??= []).push({ id, day, actual, estimate });
  await chrome.storage.local.set({ usage });
}

// A correction is no longer an outstanding reservation. Serialize it under
// the same lock, keeping its page address solely in session. The durable
// marker distinguishes a committed daily adjustment from one still owed.
async function correct(pending: Reservation[], correction: Correction, adjusted = false) {
  const { incognito, day, page, actual, estimate } = correction;
  const update: Record<string, unknown> = { usageCorrection: null };
  if (!adjusted) await daily(incognito, pending, { day, tokens: actual }, { correction, sessionUpdate: update });
  if (page) {
    // The staged session correction now carries the page until commit.
    if (!incognito) await forgetProjectionPage(correction.id);
    const current = (await chrome.storage.session.get<Record<string, UsageTotals>>(page))[page];
    if (current) update[page] = add(checkedTotals(current), actual, estimate);
  }
  await chrome.storage.session.set(update);
  if (!incognito) await clearCorrection();
}

async function clearCorrection() {
  const usage = await readJournal(chrome.storage.local);
  if (usage?.corrected) {
    delete usage.corrected;
    await chrome.storage.local.set({ usage });
  }
}

async function reservations() {
  for (const [id, { receipt }] of unstaged) {
    await stageReceipt(id, receipt);
    unstaged.delete(id);
  }
  const stored = await sessionReservations();
  const usage = await readJournal(chrome.storage.local);
  const pending = [...stored];
  for (const item of usage?.pending ?? []) {
    if (item.receipt !== undefined) await stageReceipt(item.id, item.receipt);
    const session = pending.find(entry => entry.id === item.id);
    const restored: Reservation = { ...item, incognito: false };
    if (session?.sent && session.deadline) restored.deadline = session.deadline;
    if (!live.has(item.id) && item.deadline) restored.sent = true;
    if (session) Object.assign(session, restored);
    else pending.push(restored);
  }
  if (usage?.corrections?.length) {
    const pages = await projectionPages();
    for (const item of usage.corrections) {
      const page = pages[item.id] ?? stored.find(entry => entry.id === item.id)?.page;
      if (!corrections.has(item.id)) corrections.set(item.id, { ...item, incognito: false, page });
    }
  }
  const { usageCorrection } = await chrome.storage.session.get<{ usageCorrection?: Correction }>('usageCorrection');
  if (usageCorrection) {
    checkedTotals(usageCorrection.estimate);
    checkedTotals(usageCorrection.actual);
    corrections.delete(usageCorrection.id);
    await correct(pending, usageCorrection, usage?.corrected === usageCorrection.id);
  } else if (usage?.corrected) await clearCorrection();
  for (const item of [...pending]) {
    if (live.has(item.id)) continue;
    const settled = !item.incognito && !usage?.pending?.some(entry => entry.id === item.id);
    if (item.receipt !== undefined || settled) {
      await complete(pending, item, item.receipt ?? undefined, settled);
      continue;
    }
    if (item.deadline && item.deadline > Date.now()) {
      item.sent = true;
      continue;
    }
    const half = item.amount / 2;
    const tokens = item.deadline ? {
      ...settleTokens(undefined, { input: half, output: half }), calls: 1, ...(item.sample && { samples: 1 }),
    } : undefined;
    if (tokens && item.page) await stageReceipt(item.id, tokens);
    await complete(pending, item, tokens);
  }
  // First finish any failed estimate. The correction replaces that exact
  // amount and can then be resumed even if only one storage area commits.
  for (const [id, correction] of corrections) {
    await chrome.storage.session.set({ usageCorrection: correction });
    corrections.delete(id);
    await correct(pending, correction);
  }
  if (recovering) {
    // No decoder survived the previous worker. All recoverable corrections
    // above have committed, so any other page associations are obsolete.
    if (Object.keys(await projectionPages()).length) await chrome.storage.session.remove('usageProjectionPages');
    recovering = false;
  }
  return pending;
}

// The current worker owns its active slots in memory. Only another worker's
// unresolved handoffs need an extra slot until the original deadline.
export function interruptedSlots(modelRevisionKey: string) {
  return navigator.locks.request('usage', async () => (await reservations()).flatMap(item =>
    item.slot === modelRevisionKey && item.deadline && !live.has(item.id) ? [item.deadline] : [])).catch(unavailable);
}

async function snapshot(incognito: boolean, pending: Reservation[], article?: Article): Promise<Usage> {
  const limits = await loadTokenLimits(!!article);
  const page = article && { ...await pageUsage(article), reserved: 0 };
  const { tokens, calendar } = await daily(incognito, pending);
  if (page?.overflow || tokens.overflow) unavailable();
  const today = { ...tokens, reserved: 0 };
  let refreshAt = calendar.resetAt;
  function include(scope: ScopeUsage, entry: Reservation) {
    scope.reserved += entry.amount;
    if (!entry.sent) return;
    scope.calls = (scope.calls ?? 0) + 1;
    if (entry.sample) scope.samples = (scope.samples ?? 0) + 1;
  }
  for (const entry of pending) {
    if (entry.incognito !== incognito) continue;
    if (!live.has(entry.id) && entry.deadline) refreshAt = Math.min(refreshAt, entry.deadline);
    if (calendar.day === entry.day) include(today, entry);
    if (page && entry.page === key(article)) include(page, entry);
  }
  return { incognito, page, today, limits, calendar, refreshAt };
}

type Allocation = {
  day: number;
  assertAdmission(): void;
  sending(): Promise<void>;
  sent(): Promise<void>;
  report(tokens?: UsageTotals): Promise<void>;
  endProjection(): Promise<void>;
};

class AdmissionChanged extends Error {}

// Changes during the final document check must invalidate its earlier
// admission without adding another asynchronous gap before fetch.
let budgetRevision = 0;
export function updateTokenLimits(changes: Record<string, chrome.storage.StorageChange>) {
  if (Object.keys(defaultTokenLimits).some(name => changes[name])) budgetRevision++;
}

export class UsageUnavailable extends Error {}

function unavailable(): never {
  throw new UsageUnavailable();
}

type UsageRequest = {
  address: DocumentAddress | 'sample';
  incognito: boolean;
  messages: Parameters<typeof estimateTokens>[0];
  waitSignal?: AbortSignal;
  modelRevisionKey?: string;
};

export async function withUsage(request: UsageRequest, dispatch: (allocation: Allocation) => Promise<string>) {
  for (;;) {
    const allocation = await reserveUsage(request);
    if (allocation.limit) {
      return allocation.settlement ? { settlement: allocation.settlement } : { limit: allocation.limit };
    }
    try {
      return await dispatch(allocation);
    } catch (error) {
      // No request was sent. Re-enter the lock with fresh limits and date.
      if (!(error instanceof AdmissionChanged)) throw error;
    } finally {
      await allocation.report();
    }
  }
}

// Subscribe under the usage lock so a release cannot race the refusal.
// A daily blocker also stops counting at the next local midnight. Waking
// simply requests another eligibility check, including all page reservations.
function waitForSettlement(blockers: Reservation[], signal: AbortSignal, resetAt?: number) {
  return new Promise<void>(resolve => {
    if (signal.aborted) return resolve();
    // An interrupted request no longer has a worker that can release it.
    // Wake waiters even if the panel is closed and no more events arrive.
    const deadline = Math.min(resetAt ?? Infinity, ...blockers.flatMap(item =>
      !live.has(item.id) && item.deadline ? [item.deadline] : []));
    const timer = Number.isFinite(deadline) ? setTimeout(done, deadline - Date.now()) : undefined;
    function done() {
      clearTimeout(timer);
      chrome.storage.session.onChanged.removeListener(changed);
      signal.removeEventListener('abort', done);
      resolve();
    }
    function changed({ usageReservations }: Record<string, chrome.storage.StorageChange>) {
      if (!usageReservations) return;
      const before: Reservation[] = Array.isArray(usageReservations.oldValue) ? usageReservations.oldValue : [];
      const after: Reservation[] = Array.isArray(usageReservations.newValue) ? usageReservations.newValue : [];
      if (blockers.some(({ id }) => before.some(item => item.id === id) && !after.some(item => item.id === id && item.receipt === undefined))) done();
    }
    chrome.storage.session.onChanged.addListener(changed);
    signal.addEventListener('abort', done, { once: true });
  });
}

async function reserveUsage({ address, incognito, messages, waitSignal, modelRevisionKey }: UsageRequest) {
  const session = privateSession;
  const article = address === 'sample' ? undefined
    : usageArticle(address, await send(address, { type: 'status' }));
  const { input, output } = estimateTokens(messages);
  return navigator.locks.request('usage', async () => {
    if (incognito && session !== privateSession) unavailable();
    const pending = await reservations();
    const usage = await snapshot(incognito, pending, article);
    const limit = checkTokenLimits(usage.limits, usage, input + output);
    if (limit) {
      if (!limit.temporary || !waitSignal) return { limit };
      const date = usage.calendar.day;
      const blockers = pending.filter(entry => entry.incognito === incognito
        && ((limit.today && entry.day === date) || (limit.page && article && entry.page === key(article))));
      const resetAt = limit.today ? usage.calendar.resetAt : undefined;
      return { limit, settlement: waitForSettlement(blockers, waitSignal, resetAt) };
    }
    const entry: Reservation = {
      id: crypto.randomUUID(), day: usage.calendar.day, slot: modelRevisionKey, amount: input + output,
      incognito, page: article && key(article), sample: article ? undefined : true,
    };
    const changes: Record<string, unknown> = { usageReservations: [...pending, entry] };
    if (article && entry.page) changes[entry.page] = await pageUsage(article);
    await chrome.storage.session.set(changes);
    if (!incognito) await daily(false, [...pending, entry], undefined, { savePending: true });
    live.add(entry.id);
    let finished = false;
    let verifiedAt = budgetRevision;
    // Only this allocation retains its own estimate, never the response or
    // request body. A release or a second service report cannot undo it.
    let estimate: UsageTotals | undefined;
    const settle = async (tokens?: UsageTotals) => {
      if (finished && !tokens) return;
      await navigator.locks.request('usage', async () => {
        if (incognito && session !== privateSession) return;
        // A correction may arrive while the estimate is being committed.
        const replace = estimate;
        if (finished && (!replace || !tokens || tokens.estimatedInput || tokens.estimatedOutput)) return;
        if (tokens && usedTokens(tokens) > (replace ? usedTokens(replace) : entry.amount)) budgetRevision++;
        finished = true;
        estimate = tokens?.projectedOutput ? tokens : undefined;
        live.delete(entry.id);
        if (replace && tokens) {
          awaitingReports.delete(entry.id);
          const { id, day, page } = entry;
          corrections.set(id, { id, day, page, incognito, estimate: replace, actual: tokens });
        } else {
          if (estimate && entry.page && !incognito) awaitingReports.add(entry.id);
          unstaged.set(entry.id, { incognito, receipt: tokens ?? null });
          try {
            await stageReceipt(entry.id, tokens ?? null);
          } catch {
            // Session writes may fail independently of local ones. Never
            // move an incognito attempt to the durable journal.
            if (incognito) {
              await reservations();
              return;
            }
            const usage = await readJournal(chrome.storage.local);
            const item = usage?.pending?.find(item => item.id === entry.id);
            if (item) {
              item.receipt = tokens ?? null;
              await chrome.storage.local.set({ usage });
              unstaged.delete(entry.id);
            }
            return;
          }
          unstaged.delete(entry.id);
        }
        try {
          await reservations();
        } catch {
          // The initial session write may fail before the correction is
          // staged. Keep the numeric report across a worker restart, too.
          const correction = corrections.get(entry.id);
          if (correction) await backUpCorrection(correction);
        }
      }).catch(() => {
        // Keep an already received translation. Further calls must reconcile
        // outstanding receipts under the same lock before admission.
      });
    };
    return {
      day: entry.day,
      report: settle,
      async endProjection() {
        if (awaitingReports.delete(entry.id)) {
          await navigator.locks.request('usage', () => forgetProjectionPage(entry.id));
        }
      },
      sending: () => navigator.locks.request('usage', async () => {
        const all = await reservations();
        const attempt = all.find(item => item.id === entry.id);
        if (!attempt) throw new Error('Missing reservation');
        verifiedAt = budgetRevision;
        // Do not count our own reservation twice. Re-enter admission on
        // refusal so shrinking and settlement waits follow their usual path.
        const other = all.filter(item => item.id !== entry.id);
        const latest = await snapshot(incognito, other, article);
        if (entry.day !== latest.calendar.day || checkTokenLimits(latest.limits, latest, entry.amount)) {
          throw new AdmissionChanged();
        }
        attempt.deadline = Date.now() + transportTimeout;
        if (incognito) await chrome.storage.session.set({ usageReservations: all });
        else await daily(false, all, undefined, { savePending: true });
      }).catch(error => {
        if (error instanceof AdmissionChanged) throw error;
        unavailable();
      }),
      sent: () => {
        const deadline = Date.now() + transportTimeout;
        return navigator.locks.request('usage', async () => {
          const all = await reservations();
          const attempt = all.find(item => item.id === entry.id);
          if (!attempt || attempt.sent) return;
          attempt.sent = true;
          const changed = attempt.deadline !== deadline;
          attempt.deadline = deadline;
          const changes: Record<string, unknown> = { usageReservations: all };
          const page = entry.page && (await chrome.storage.session.get<Record<string, PageUsage>>(entry.page))[entry.page];
          const first = page && page.pageDay !== entry.day;
          if (entry.page && first) changes[entry.page] = { ...page, pageDay: entry.day };
          if (first || (changed && !incognito)) {
            await daily(incognito, all, first ? { day: entry.day, tokens: { pages: 1 } } : undefined,
              { savePending: true, sessionUpdate: changes });
          }
          await chrome.storage.session.set(changes);
        });
      },
      assertAdmission() {
        if (entry.day !== usageCalendar().day || verifiedAt !== budgetRevision) throw new AdmissionChanged();
      },
    };
  }).catch(unavailable);
}

export async function readUsage(sender: chrome.runtime.MessageSender, address?: DocumentAddress, windowId?: number) {
  const view = extensionPage(sender);
  if (!view) return;
  if (view === 'options') {
    const incognito = sender.tab?.incognito ?? (await chrome.windows.getLastFocused()).incognito;
    return navigator.locks.request('usage', async () => snapshot(incognito, await reservations()));
  }
  // The trusted popup reads its own Chrome window. The last focused
  // window may belong to a different article or browsing mode.
  if (sender.tab || windowId === undefined || !Number.isSafeInteger(windowId) || windowId < 0) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (!tab) return;
  if (!address) return navigator.locks.request('usage', async () => snapshot(tab.incognito, await reservations()));
  if (tab.id !== address.tabId) return;
  const active = await send(address, { type: 'status' });
  const article = active && usageArticle(address, active);
  return navigator.locks.request('usage', async () => snapshot(tab.incognito, await reservations(), article));
}

export function leaveArticle(article: Article) {
  return navigator.locks.request('usage', () => {
    for (const current of checking) if (key(current) === key(article)) checking.delete(current);
    return chrome.storage.session.remove(key(article));
  });
}

export function closeTab(tabId: number) {
  // Chrome may tear down a document before its pagehide message is delivered.
  return navigator.locks.request('usage', async () => {
    for (const current of checking) if (current.tabId === tabId) checking.delete(current);
    const prefix = `usage:${tabId}:`;
    const keys = (await chrome.storage.session.getKeys()).filter(name => name.startsWith(prefix));
    if (keys.length) await chrome.storage.session.remove(keys);
  });
}

// Chrome may wake the worker only after another Incognito window has
// opened. Replaying create/remove events against the previous membership
// preserves the instant the last window closed. Seed once, since windows
// can predate the reader granting the extension Incognito access.
async function privateWindows() {
  const { usagePrivateWindows } = await chrome.storage.session.get<{ usagePrivateWindows?: number[] }>('usagePrivateWindows');
  return usagePrivateWindows;
}

async function trackPrivateWindows() {
  if (await privateWindows()) return;
  const windows = await chrome.windows.getAll();
  const ids = windows.flatMap(window => window.incognito && window.id !== undefined ? [window.id] : []);
  if (!ids.length) unavailable();
  await chrome.storage.session.set({ usagePrivateWindows: ids });
}

export function updatePrivateWindows(id: number, created: boolean) {
  return navigator.locks.request('usage', async () => {
    const windows = await privateWindows();
    if (!windows || windows.includes(id) === created) return;
    const remaining = created ? [...windows, id] : windows.filter(value => value !== id);
    if (remaining.length) return chrome.storage.session.set({ usagePrivateWindows: remaining });
    privateSession = Symbol();
    for (const [id, receipt] of unstaged) if (receipt.incognito) unstaged.delete(id);
    for (const [id, correction] of corrections) if (correction.incognito) corrections.delete(id);
    const { usageCorrection } = await chrome.storage.session.get<{ usageCorrection?: Correction }>('usageCorrection');
    if (usageCorrection?.incognito) await chrome.storage.session.remove('usageCorrection');
    const pending = await sessionReservations();
    const regular = pending.filter(item => !item.incognito);
    for (const item of pending) if (item.incognito) live.delete(item.id);
    if (regular.length !== pending.length) await chrome.storage.session.set({ usageReservations: regular });
    await chrome.storage.session.remove(['usage', 'usagePrivateWindows']);
  });
}
