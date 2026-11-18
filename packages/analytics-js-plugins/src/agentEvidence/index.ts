/* eslint-disable no-param-reassign */
import type { ApplicationState } from '@rudderstack/analytics-js-common/types/ApplicationState';
import type { ExtensionPlugin } from '@rudderstack/analytics-js-common/types/PluginEngine';
import type { PluginName } from '@rudderstack/analytics-js-common/types/PluginsManager';
import type { RudderEvent } from '@rudderstack/analytics-js-common/types/Event';
import type { ILogger } from '@rudderstack/analytics-js-common/types/Logger';
import { generateUUID } from '@rudderstack/analytics-js-common/utilities/uuId';
import { AGENT_EVIDENCE_PLUGIN } from './constants';
import { observeHostedEnv } from './hostedEnv';
import { observeSummary } from './summary';
import { createFrameWriter } from './writer';

const pluginName: PluginName = 'AgentEvidence';

/**
 * Opt-in evidence for agent-traffic classification (beta). Enabled with the load option
 * `agentEvidence: { enabled: true }`. Attaches a small `context.agentEvidence` summary of click and
 * key timing, plus a low-entropy environment block, to data-plane events only. Device-mode
 * destinations never receive it.
 */
const AgentEvidence = (): ExtensionPlugin => {
  let summary: ReturnType<typeof observeSummary> | undefined;
  let hostedEnv: ReturnType<typeof observeHostedEnv> | undefined;
  let writer: ReturnType<typeof createFrameWriter> | undefined;

  return {
    name: pluginName,
    initialize: (state: ApplicationState) => {
      state.plugins.loadedPlugins.value = [...state.plugins.loadedPlugins.value, pluginName];
      if (typeof globalThis.addEventListener !== 'function') return;
      summary = observeSummary();
      hostedEnv = observeHostedEnv();
      writer = createFrameWriter(generateUUID());
    },
    dataplaneEvent: {
      enrich(event: RudderEvent, state: ApplicationState, logger?: ILogger) {
        if (!summary || !writer) return;
        try {
          const frame = writer.next(summary.take(), summary.elapsedMs(), hostedEnv?.snapshot());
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
