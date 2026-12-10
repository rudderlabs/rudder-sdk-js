import { canCollect } from '../../src/agentEvidence/environment';

describe('AgentEvidence - environment check', () => {
  it('collects only in globals that have both addEventListener and a document', () => {
    const listen = () => {};

    expect(canCollect()).toBe(true);
    expect(canCollect({ addEventListener: listen, document: {} })).toBe(true);
    // Service worker and other worker globals.
    expect(canCollect({ addEventListener: listen })).toBe(false);
    expect(canCollect({ document: {} })).toBe(false);
  });
});
