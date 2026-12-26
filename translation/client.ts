import { backoff } from '../models/failure';
import type { RuleRefs } from './rules';
import type { SelectionRequest } from '../selection/format';
import type { DispatchCheck, TranslationReply, TranslationRequest } from './protocol';

export function checkRules({ prompt, target, glossaryRevision }: RuleRefs): Promise<boolean> {
  return chrome.runtime.sendMessage({ type: 'rules.check', prompt, target, glossaryRevision }).catch(() => false);
}

export function request(input: TranslationRequest | SelectionRequest, signal: AbortSignal, verify: () => boolean, retries = 0) {
  return new Promise<TranslationReply>(resolve => {
    const port = chrome.runtime.connect({ name: 'translation' });
    function finish(reply: TranslationReply) {
      signal.removeEventListener('abort', cancel);
      port.disconnect();
      resolve(reply);
    }
    function cancel() {
      finish({ error: 'network' });
    }
    port.onMessage.addListener((message: TranslationReply | DispatchCheck) => {
      if (!('verify' in message)) return finish(message);
      if (!signal.aborted && verify()) port.postMessage({ confirmed: true });
      else finish({ withdrawn: true });
    });
    port.onDisconnect.addListener(cancel);
    signal.addEventListener('abort', cancel);
    port.postMessage({ ...input, retries });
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
