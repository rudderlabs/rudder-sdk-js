import { COLLECTOR_VERSION, SCHEMA_VERSION } from './constants';
import type { AgentEvidenceFrame, HostedEnvBlock, SummaryDelta } from './types';

/**
 * Builds the frames attached to data-plane events. Each frame carries the counter deltas since the
 * previous frame, so consumers sum the frames of a session without double counting. The hosted-env
 * block is small and goes on every frame.
 */
const createFrameWriter = (windowId: string) => {
  let sequence = 0;
  return {
    next(
      summary: SummaryDelta,
      elapsedMs: number,
      hostedEnv: HostedEnvBlock | undefined,
    ): AgentEvidenceFrame {
      const frame: AgentEvidenceFrame = {
        schemaVersion: SCHEMA_VERSION as 2,
        profile: 'summary',
        collectorVersion: COLLECTOR_VERSION,
        windowId,
        sequence,
        elapsedMs,
        summary,
        ...(hostedEnv ? { hostedEnv } : {}),
      };
      sequence += 1;
      return frame;
    },
  };
};

export { createFrameWriter };
