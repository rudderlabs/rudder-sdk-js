import { EXCLUDE_ATTRIBUTE, EXCLUDE_VALUE } from './constants';

// The autocomplete attribute holds space-separated tokens, for example `section-checkout billing cc-number`.
const SENSITIVE_AUTOCOMPLETE = /(^|\s)(cc-|one-time-code|current-password|new-password)/i;

type NodeLike = {
  tagName?: unknown;
  type?: unknown;
  isContentEditable?: unknown;
  getAttribute?: (name: string) => string | null;
  parentNode?: NodeLike | null;
};

const isTextControl = (node: NodeLike): boolean =>
  node.tagName === 'INPUT' || node.tagName === 'TEXTAREA' || node.isContentEditable === true;

const isSensitiveField = (node: NodeLike): boolean =>
  node.type === 'password' ||
  SENSITIVE_AUTOCOMPLETE.test(node.getAttribute?.('autocomplete') || '');

const isExcludedNode = (node: NodeLike): boolean =>
  node.getAttribute?.(EXCLUDE_ATTRIBUTE) === EXCLUDE_VALUE;

const getAncestors = (target: EventTarget | null): NodeLike[] => {
  const nodes: NodeLike[] = [];
  let node = target as NodeLike | null;
  while (node) {
    nodes.push(node);
    node = node.parentNode ?? null;
  }
  return nodes;
};

/**
 * Decides whether the collector must drop the timing of a key event and only count it.
 *
 * The check fails closed. It measures a key event only when the event starts on a text control that
 * it can inspect (input, textarea or contenteditable element), and that control is not sensitive
 * (password, card, one-time-code) or inside a customer-excluded element. A closed shadow root hides
 * the real control behind its host, so such events, and events from any other origin, are dropped.
 *
 * Window-level listeners see events from an open shadow root retargeted to the shadow host, so the check
 * reads `composedPath()`. It does not use `Element.closest`, which IE11 does not support. When
 * `composedPath` is not available, it walks the `parentNode` ancestors instead.
 */
const shouldDropKeyTiming = (event: Event): boolean => {
  // eslint-disable-next-line compat/compat -- The call runs only when composedPath exists
  const path = typeof event.composedPath === 'function' ? (event.composedPath() as NodeLike[]) : [];
  const nodes = path.length > 0 ? path : getAncestors(event.target);
  const origin = nodes[0];
  if (!origin || !isTextControl(origin) || isSensitiveField(origin)) return true;
  return nodes.some(isExcludedNode);
};

export { shouldDropKeyTiming };
