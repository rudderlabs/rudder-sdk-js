import { batch, effect } from '@preact/signals-core';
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

  it('reports itself as loaded only when it can already enrich events', () => {
    const plugin = AgentEvidence();
    let frameAtLoad: any;
    const dispose = effect(() => {
      if (state.plugins.loadedPlugins.value.includes('AgentEvidence')) {
        frameAtLoad = enrichNext(plugin);
      }
    });
    plugin.initialize?.(state);
    dispose();

    expect(frameAtLoad).toMatchObject({ profile: 'summary', sequence: 0 });
  });

  // Analytics.consent() sets both signals in one batch. The tests set postConsent first to match that order.
  const giveConsent = (discardPreConsentEvents: boolean) => {
    state.consents.postConsent.value = { discardPreConsentEvents };
    state.consents.preConsent.value = { ...state.consents.preConsent.value, enabled: false };
  };

  it('restarts at the consent change when pre-consent events are discarded', () => {
    state.consents.preConsent.value = { ...state.consents.preConsent.value, enabled: true };
    const plugin = AgentEvidence();
    plugin.initialize?.(state);

    window.dispatchEvent(new MouseEvent('mousemove'));
    const beforeConsent = enrichNext(plugin);
    // Pre-consent interaction after the last pre-consent event: must be dropped.
    window.dispatchEvent(new MouseEvent('mousemove'));
    giveConsent(true);
    // Post-consent interaction before the next event: must be kept.
    window.dispatchEvent(new MouseEvent('mousemove'));
    const afterConsent = enrichNext(plugin);

    expect(beforeConsent.summary.mouseMoves).toBe(1);
    expect(afterConsent.summary.mouseMoves).toBe(1);
    expect(afterConsent.sequence).toBe(0);
    expect(afterConsent.windowId).not.toBe(beforeConsent.windowId);
  });

  it('resets before a replayed event when the consent subscription is still deferred', () => {
    state.consents.preConsent.value = { ...state.consents.preConsent.value, enabled: true };
    const plugin = AgentEvidence();
    plugin.initialize?.(state);

    const beforeConsent = enrichNext(plugin);
    window.dispatchEvent(new MouseEvent('mousemove'));
    let replayed: any;
    // Buffered consent replay: subscribers run only after the batch, so enrich must reset first.
    batch(() => {
      giveConsent(true);
      replayed = enrichNext(plugin);
    });
    window.dispatchEvent(new MouseEvent('mousemove'));
    const next = enrichNext(plugin);

    expect(replayed.summary.mouseMoves).toBe(0);
    expect(replayed.windowId).not.toBe(beforeConsent.windowId);
    // The deferred subscription must not reset a second time.
    expect(next).toMatchObject({
      windowId: replayed.windowId,
      sequence: 1,
      summary: { mouseMoves: 1 },
    });
  });

  it('keeps the evidence collected before consent when pre-consent events are kept', () => {
    state.consents.preConsent.value = { ...state.consents.preConsent.value, enabled: true };
    const plugin = AgentEvidence();
    plugin.initialize?.(state);

    const beforeConsent = enrichNext(plugin);
    window.dispatchEvent(new MouseEvent('mousemove'));
    giveConsent(false);
    window.dispatchEvent(new MouseEvent('mousemove'));
    const afterConsent = enrichNext(plugin);

    expect(afterConsent.summary.mouseMoves).toBe(2);
    expect(afterConsent.sequence).toBe(1);
    expect(afterConsent.windowId).toBe(beforeConsent.windowId);
  });

  it('does nothing when it was not initialized', () => {
    const event: any = { type: 'track', context: {} };
    (AgentEvidence().dataplaneEvent as ExtensionPoint).enrich!(event, state);
    expect(event.context.agentEvidence).toBeUndefined();
  });
});
