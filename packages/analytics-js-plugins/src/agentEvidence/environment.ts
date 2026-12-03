type GlobalLike = { addEventListener?: unknown; document?: unknown };

/**
 * Collectors need a page. Worker globals (for example a service worker) have `addEventListener`
 * but no `document`, so the plugin does not collect there.
 */
const canCollect = (env: GlobalLike = globalThis): boolean =>
  typeof env.addEventListener === 'function' && typeof env.document !== 'undefined';

export { canCollect };
