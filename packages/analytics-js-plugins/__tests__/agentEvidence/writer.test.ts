import { createFrameWriter } from '../../src/agentEvidence/writer';
import type { HostedEnvBlock, SummaryDelta } from '../../src/agentEvidence/types';

const env = { schemaVersion: 1, collectorVersion: 'hosted-env-1' } as unknown as HostedEnvBlock;
const summary = { clicks: 1, clickHoldMsMin: 1.5 } as unknown as SummaryDelta;

describe('AgentEvidence - frame writer', () => {
  it('numbers frames per window and attaches the hosted-env block to each frame', () => {
    const writer = createFrameWriter('w-1');
    const frames = [writer.next(summary, 10, env), writer.next(summary, 20, env)];

    expect(
      frames.map(f => [f.schemaVersion, f.profile, f.windowId, f.sequence, f.elapsedMs]),
    ).toEqual([
      [2, 'summary', 'w-1', 0, 10],
      [2, 'summary', 'w-1', 1, 20],
    ]);
    expect(frames.every(f => f.hostedEnv === env && f.summary === summary)).toBe(true);
  });

  it('omits the hosted-env block when it is not available', () => {
    expect(createFrameWriter('w-2').next(summary, 0, undefined).hostedEnv).toBeUndefined();
  });
});
