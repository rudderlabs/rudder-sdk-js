import { EXCLUDE_ATTRIBUTE, EXCLUDE_VALUE } from './constants';

const SENSITIVE_AUTOCOMPLETE = /^(cc-|one-time-code|current-password|new-password)/i;

/**
 * Key timing on these fields can leak content. Collectors drop their key events and only count them.
 */
const isSensitiveTarget = (target: EventTarget | null): boolean => {
  const element = target as HTMLElement | null;
  if (!element || typeof element.closest !== 'function') return false;
  if ((element as HTMLInputElement).type === 'password') return true;
  const autocomplete = element.getAttribute?.('autocomplete') || '';
  if (SENSITIVE_AUTOCOMPLETE.test(autocomplete)) return true;
  return Boolean(element.closest(`[${EXCLUDE_ATTRIBUTE}="${EXCLUDE_VALUE}"]`));
};

export { isSensitiveTarget };
