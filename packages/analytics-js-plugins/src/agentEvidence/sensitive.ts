import { EXCLUDE_ATTRIBUTE, EXCLUDE_VALUE } from './constants';

// The autocomplete attribute holds space-separated tokens, for example `section-checkout billing cc-number`.
const SENSITIVE_AUTOCOMPLETE = /(^|\s)(cc-|one-time-code|current-password|new-password)/i;

type NodeLike = {
  type?: unknown;
  getAttribute?: (name: string) => string | null;
  parentNode?: NodeLike | null;
};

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
 * Key timing on these fields can leak content. Collectors drop their key events and only count them.
 *
 * Window-level listeners see events from an open shadow root retargeted to the shadow host, so the check
 * reads `composedPath()`. It does not use `Element.closest`, which IE11 does not support. When
 * `composedPath` is not available, it walks the `parentNode` ancestors instead.
 */
const isSensitiveEvent = (event: Event): boolean => {
  // eslint-disable-next-line compat/compat -- The call runs only when composedPath exists
  const path = typeof event.composedPath === 'function' ? (event.composedPath() as NodeLike[]) : [];
  const nodes = path.length > 0 ? path : getAncestors(event.target);
  const origin = nodes[0];
  if (origin && isSensitiveField(origin)) return true;
  return nodes.some(isExcludedNode);
};

export { isSensitiveEvent };
