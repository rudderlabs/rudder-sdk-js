/* eslint-disable no-param-reassign */
import type { ApplicationState } from '@rudderstack/analytics-js-common/types/ApplicationState';
import type { ExtensionPlugin } from '@rudderstack/analytics-js-common/types/PluginEngine';
import type { PluginName } from '@rudderstack/analytics-js-common/types/PluginsManager';
import type { RudderEvent } from '@rudderstack/analytics-js-common/types/Event';
import type { ILogger } from '@rudderstack/analytics-js-common/types/Logger';
import { generateUUID } from '@rudderstack/analytics-js-common/utilities/uuId';
import { AGENT_EVIDENCE_PLUGIN } from './constants';
import { canCollect } from './environment';
import { observeHostedEnv } from './hostedEnv';
import { observeSummary } from './summary';
import { createFrameWriter } from './writer';

const pluginName: PluginName = 'AgentEvidence';

type Collectors = {
  summary: ReturnType<typeof observeSummary>;
  hostedEnv: ReturnType<typeof observeHostedEnv>;
  writer: ReturnType<typeof createFrameWriter>;
};

// Starts collection with fresh counters and a new window ID.
const startCollectors = (): Collectors => ({
  summary: observeSummary(),
  hostedEnv: observeHostedEnv(),
  writer: createFrameWriter(generateUUID()),
});

const stopCollectors = (collectors: Collectors) => {
  collectors.summary.stop();
  collectors.hostedEnv.stop();
};

/**
 * Opt-in evidence for agent-traffic classification (beta). Enabled with the load option
 * `agentEvidence: { enabled: true }`. Attaches a small `context.agentEvidence` summary of click and
 * key timing, plus a low-entropy environment block, to data-plane events only. Device-mode
 * destinations never receive it.
 */
const AgentEvidence = (): ExtensionPlugin => {
  let collectors: Collectors | undefined;
  let isAwaitingConsent = false;

  return {
    name: pluginName,
    initialize: (state: ApplicationState) => {
      if (canCollect()) {
        collectors = startCollectors();
        isAwaitingConsent = state.consents.preConsent.value.enabled === true;
      }
      // Report the plugin as loaded only after the collectors exist. Loading the last plugin can
      // release buffered events at once, and those events must get evidence frames too.
      state.plugins.loadedPlugins.value = [...state.plugins.loadedPlugins.value, pluginName];
    },
    dataplaneEvent: {
      enrich(event: RudderEvent, state: ApplicationState, logger?: ILogger) {
        if (!collectors) return;
        try {
          if (isAwaitingConsent && state.consents.preConsent.value.enabled !== true) {
            isAwaitingConsent = false;
            // The SDK discards the pre-consent events. Drop the evidence collected before consent too.
            if (state.consents.postConsent.value.discardPreConsentEvents === true) {
              stopCollectors(collectors);
              collectors = startCollectors();
            }
          }
          const { summary, hostedEnv, writer } = collectors;
          const frame = writer.next(summary.take(), summary.elapsedMs(), hostedEnv.snapshot());
          event.context.agentEvidence = frame as unknown as RudderEvent['context'][string];
        } catch (err) {
          logger?.error(`${AGENT_EVIDENCE_PLUGIN}:: Failed to attach agent evidence.`, err);
        }
      },
    },
  };
};

export { AgentEvidence };

export default AgentEvidence;
