import { backoff } from '../models/failure';
import type { checkSnapshot, OperationRefs } from './rules';
import type { SelectionRequest } from '../selection/format';
import type { DispatchCheck, DispatchVerification, Receipt, TranslationReply, TranslationRequest } from './protocol';

export function checkRules({ model, prompt, target, glossaryRevision, shared }: OperationRefs): ReturnType<typeof checkSnapshot> {
  return chrome.runtime.sendMessage({ type: 'rules.check', model, prompt, target, glossaryRevision, shared }).catch(() => 'rules');
}

export function request(
  input: TranslationRequest | SelectionRequest, signal: AbortSignal, verify: (check: DispatchVerification) => boolean,
  retries = 0, onWait?: (queued: boolean) => void, positions = new Map<string, { queried?: boolean }>(),
) {
  return new Promise<TranslationReply & { acknowledge?: (accepted: string[], paragraphs?: number) => void }>(resolve => {
    const port = chrome.runtime.connect({ name: 'translation' });
    function finish(reply: TranslationReply) {
      signal.removeEventListener('abort', cancel);
      port.disconnect();
      resolve(reply);
    }
    function cancel() {
      // A lost background connection cannot tell us whether the service
      // received this text. Only a transport failure permits automatic retry.
      finish({ error: 'interrupted' });
    }
    port.onMessage.addListener((message: (TranslationReply & { receiptRequired?: boolean }) | DispatchCheck) => {
      if ('queried' in message) {
        for (const id of message.queried) {
          const position = positions.get(id);
          if (position) position.queried = true;
        }
        return;
      }
      if ('waiting' in message) return onWait?.(message.waiting);
      if ('verify' in message) {
        if (!signal.aborted && verify(message)) port.postMessage({ confirmed: true });
        else finish({ withdrawn: true });
        return;
      }
      if (!message.receiptRequired) return finish(message);
      // Keep the original connection only until the document reports
      // which items were actually displayed, including equivalent copies.
      resolve({ ...message, acknowledge(accepted, paragraphs) {
        signal.removeEventListener('abort', cancel);
        try {
          if (!signal.aborted) port.postMessage({ accepted, paragraphs } satisfies Receipt);
        } catch {
          // A disconnected worker cannot store the result. Keep the translation.
        } finally {
          port.disconnect();
        }
      } });
    });
    port.onDisconnect.addListener(cancel);
    signal.addEventListener('abort', cancel);
    // The same position may be checked again under a shorter context or
    // after a wait. Only the per-attempt ids cross this port.
    const queried = [...positions].flatMap(([id, item]) => item.queried ? [id] : []);
    port.postMessage({ ...input, retries, queried });
  });
}

export function retryDeadline(reply: TranslationReply, retries: number) {
  if (!('error' in reply) || (reply.error !== 'network' && reply.error !== 'rate')) return;
  return Math.max(reply.retryAt ?? 0, Date.now() + backoff(reply.error, retries));
}

export function wait(delay: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const timer = setTimeout(finish, Math.min(delay, 2_147_483_647));
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish);
  });
}
