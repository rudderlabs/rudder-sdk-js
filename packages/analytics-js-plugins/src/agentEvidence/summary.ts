import {
  BURST_KEY_GAP_MS,
  MAX_HOLD_MS,
  MAX_KEY_GAP_MS,
  NO_MOVE_WINDOW_MS,
  SHORT_CLICK_MS,
  SHORT_KEY_MS,
} from './constants';
import { shouldDropKeyTiming } from './sensitive';
import type { SummaryCounters, SummaryDelta } from './types';

const emptyCounters = (): SummaryCounters => ({
  clicks: 0,
  shortClicks: 0,
  clickHoldMsSum: 0,
  mouseMoves: 0,
  clicksNoMove: 0,
  keys: 0,
  shortKeys: 0,
  keyHoldMsSum: 0,
  keyGaps: 0,
  burstKeyGaps: 0,
  keyGapMsSum: 0,
  pastes: 0,
  touchEvents: 0,
  excludedKeys: 0,
});

const round = (value: number): number => Math.round(value * 10) / 10;

/**
 * Content-free summary collector. It keeps running counters of click and key timing and returns
 * the change since the previous call to `take()`. It never stores typed characters, values,
 * coordinates, clipboard text or selectors.
 */
const observeSummary = (env: typeof window = globalThis as typeof window) => {
  const totals = emptyCounters();
  let sent = emptyCounters();
  let clickHoldMsMin: number | null = null;
  // Pending presses are keyed by mouse button or by physical key (`event.code`). They stay in memory only
  // until release. `event.key` is never read, because it can hold the typed character.
  const pendingClicks = new Map<number, { downAt: number; noMove: boolean }>();
  const pendingKeys = new Map<string, number>();
  const removers: (() => void)[] = [];
  const started = env.performance.now();
  let lastMoveAt = Number.NEGATIVE_INFINITY;
  let lastKeyDownAt: number | undefined;

  const now = () => env.performance.now() - started;
  // Capture phase on window, so page handlers that stop propagation do not hide the events.
  const listen = (type: string, handler: (event: any) => void) => {
    env.addEventListener(type, handler, { passive: true, capture: true });
    removers.push(() => env.removeEventListener(type, handler, { capture: true }));
  };
  // Only pair holds when a physical key code is present. Without `event.code` (IE11, some virtual
  // keyboards), overlapping presses cannot be paired safely without reading `event.key`.
  const keyIdOf = (event: KeyboardEvent): string => event.code || '';

  listen('mousemove', () => {
    totals.mouseMoves += 1;
    lastMoveAt = now();
  });
  listen('mousedown', (event: MouseEvent) => {
    const downAt = now();
    pendingClicks.set(event.button, { downAt, noMove: downAt - lastMoveAt > NO_MOVE_WINDOW_MS });
  });
  listen('mouseup', (event: MouseEvent) => {
    const press = pendingClicks.get(event.button);
    // Orphan mouseup events (no matching mousedown) are ignored.
    if (!press) return;
    pendingClicks.delete(event.button);
    const hold = now() - press.downAt;
    // Drags and long presses are not clicks.
    if (hold > MAX_HOLD_MS) return;
    totals.clicks += 1;
    totals.clickHoldMsSum += hold;
    if (hold < SHORT_CLICK_MS) totals.shortClicks += 1;
    if (press.noMove) totals.clicksNoMove += 1;
    clickHoldMsMin = clickHoldMsMin === null ? hold : Math.min(clickHoldMsMin, hold);
  });
  listen('keydown', (event: KeyboardEvent) => {
    if (event.repeat) return;
    if (shouldDropKeyTiming(event)) {
      totals.excludedKeys += 1;
      return;
    }
    const downAt = now();
    if (lastKeyDownAt !== undefined) {
      const gap = downAt - lastKeyDownAt;
      // Pauses longer than the limit are not typing gaps.
      if (gap <= MAX_KEY_GAP_MS) {
        totals.keyGaps += 1;
        totals.keyGapMsSum += gap;
        if (gap < BURST_KEY_GAP_MS) totals.burstKeyGaps += 1;
      }
    }
    lastKeyDownAt = downAt;
    const keyId = keyIdOf(event);
    if (keyId) pendingKeys.set(keyId, downAt);
  });
  listen('keyup', (event: KeyboardEvent) => {
    const keyId = keyIdOf(event);
    if (!keyId) return;
    const downAt = pendingKeys.get(keyId);
    if (downAt === undefined) return;
    pendingKeys.delete(keyId);
    if (shouldDropKeyTiming(event)) return;
    const hold = now() - downAt;
    if (hold > MAX_HOLD_MS) return;
    totals.keys += 1;
    totals.keyHoldMsSum += hold;
    if (hold < SHORT_KEY_MS) totals.shortKeys += 1;
  });
  listen('paste', () => {
    totals.pastes += 1;
  });
  listen('touchstart', () => {
    totals.touchEvents += 1;
  });

  return {
    /**
     * Returns the counters observed since the previous call. Consumers sum these deltas per session.
     */
    take(): SummaryDelta {
      const delta = emptyCounters();
      (Object.keys(totals) as (keyof SummaryCounters)[]).forEach(name => {
        delta[name] = round(totals[name] - sent[name]);
      });
      sent = { ...totals };
      const min = clickHoldMsMin === null ? null : round(clickHoldMsMin);
      clickHoldMsMin = null;
      return { ...delta, clickHoldMsMin: min };
    },
    elapsedMs(): number {
      return round(now());
    },
    stop() {
      removers.forEach(remove => remove());
      pendingClicks.clear();
      pendingKeys.clear();
    },
  };
};

export { observeSummary };
