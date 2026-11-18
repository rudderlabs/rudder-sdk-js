import type { ExtensionPoint } from '@rudderstack/analytics-js-common/types/PluginEngine';
import { AgentEvidence } from '../../src/agentEvidence';
import { resetState, state } from '../../__mocks__/state';

describe('Plugin - AgentEvidence', () => {
  beforeEach(() => resetState());

  const enrichNext = (plugin: ReturnType<typeof AgentEvidence>) => {
    const event: any = { type: 'track', context: {} };
    (plugin.dataplaneEvent as ExtensionPoint).enrich!(event, state);
    return event.context.agentEvidence;
  };

  it('registers as loaded', () => {
    AgentEvidence().initialize?.(state);
    expect(state.plugins.loadedPlugins.value.includes('AgentEvidence')).toBe(true);
  });

  it('attaches small summary frames with delta counters to data-plane events', () => {
    const plugin = AgentEvidence();
    plugin.initialize?.(state);

    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 1, clientY: 2 }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 3, clientY: 4 }));
    const first = enrichNext(plugin);
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 6 }));
    const second = enrichNext(plugin);

    expect(first).toMatchObject({
      schemaVersion: 2,
      profile: 'summary',
      collectorVersion: 'agent-evidence-summary-1',
      sequence: 0,
      summary: { mouseMoves: 2 },
    });
    expect(second).toMatchObject({ sequence: 1, summary: { mouseMoves: 1 } });
    expect(second.windowId).toBe(first.windowId);
    expect(first.hostedEnv.collectorVersion).toBe('hosted-env-1');
    expect(second.hostedEnv.collectorVersion).toBe('hosted-env-1');
    // No coordinates or raw interaction lists leave the browser.
    expect(JSON.stringify(first)).not.toMatch(/clientX|"events"/);
    expect(new TextEncoder().encode(JSON.stringify(first)).length).toBeLessThan(900);
  });

  it('does nothing when it was not initialized', () => {
    const event: any = { type: 'track', context: {} };
    (AgentEvidence().dataplaneEvent as ExtensionPoint).enrich!(event, state);
    expect(event.context.agentEvidence).toBeUndefined();
  });
});
