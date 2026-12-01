export type HostedEnvBlock = {
  schemaVersion: 1;
  collectorVersion: string;
  gpu: { class: 'software' | 'hardware' | 'unavailable'; vendorFamily: string };
  frame: (number | null)[];
  dpr: number | null;
  hardwareConcurrency: number | null;
  deviceMemory: number | null;
  rttBucket: number | null;
  focusAtLoad: boolean | null;
  inputs: { trusted: number; unfocused: number }; // running totals for the page, not deltas
  automation: { webdriver: boolean };
};

export type SummaryCounters = {
  clicks: number; // same-button mousedown->mouseup pairs, held up to 2,000 ms
  shortClicks: number; // clicks held less than 15 ms
  clickHoldMsSum: number;
  mouseMoves: number;
  clicksNoMove: number; // diagnostic: no mousemove in the 500 ms before the mousedown
  keys: number; // same-key keydown->keyup pairs (no auto-repeat), held up to 2,000 ms
  shortKeys: number; // keys held less than 10 ms
  keyHoldMsSum: number;
  keyGaps: number; // keydown->keydown gaps up to 2,000 ms
  burstKeyGaps: number; // gaps less than 5 ms
  keyGapMsSum: number;
  pastes: number;
  touchEvents: number; // touchstart events; guard for the desktop pointer rules
  excludedKeys: number; // key presses dropped from timing (sensitive fields, customer-excluded elements, or non-text controls)
};

export type SummaryDelta = SummaryCounters & {
  clickHoldMsMin: number | null; // shortest click hold in this frame, null when no click completed
};

export type AgentEvidenceFrame = {
  schemaVersion: 2;
  profile: 'summary';
  collectorVersion: string;
  windowId: string;
  sequence: number;
  elapsedMs: number;
  summary: SummaryDelta;
  hostedEnv?: HostedEnvBlock;
};
