const AGENT_EVIDENCE_PLUGIN = 'AgentEvidencePlugin';
const SCHEMA_VERSION = 2;
const COLLECTOR_VERSION = 'agent-evidence-summary-1';
const HOSTED_ENV_VERSION = 'hosted-env-1';
const EXCLUDE_ATTRIBUTE = 'data-rudder-evidence';
const EXCLUDE_VALUE = 'exclude';

// Summary thresholds, in milliseconds. They come from the lab traces of humans and browser agents.
const SHORT_CLICK_MS = 15;
const SHORT_KEY_MS = 10;
const BURST_KEY_GAP_MS = 5;
// Presses held longer than this are drags or long presses, not clicks or key strokes.
const MAX_HOLD_MS = 2000;
// Gaps longer than this between two key presses are pauses, not typing gaps.
const MAX_KEY_GAP_MS = 2000;
// A click counts as "no move" when no mousemove arrived in this window before the mousedown.
const NO_MOVE_WINDOW_MS = 500;

export {
  AGENT_EVIDENCE_PLUGIN,
  SCHEMA_VERSION,
  COLLECTOR_VERSION,
  HOSTED_ENV_VERSION,
  EXCLUDE_ATTRIBUTE,
  EXCLUDE_VALUE,
  SHORT_CLICK_MS,
  SHORT_KEY_MS,
  BURST_KEY_GAP_MS,
  MAX_HOLD_MS,
  MAX_KEY_GAP_MS,
  NO_MOVE_WINDOW_MS,
};
