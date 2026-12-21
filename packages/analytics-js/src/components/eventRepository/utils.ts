import type { IntegrationOpts } from '@rudderstack/analytics-js-common/types/Integration';
import { clone, has, pick } from 'ramda';
import { mergeDeepRight } from '@rudderstack/analytics-js-common/utilities/object';
import type { ApplicationState } from '@rudderstack/analytics-js-common/types/ApplicationState';
import type { RudderEvent } from '@rudderstack/analytics-js-common/types/Event';
import { getConsentManagementContext } from '../eventManager/utilities';

/**
 * Filters and returns the user supplied integrations config that should take preference over the destination specific integrations config
 * @param eventIntgConfig User supplied integrations config at event level
 * @param destinationsIntgConfig Cumulative integrations config from all destinations
 * @returns Filtered user supplied integrations config
 */
const getOverriddenIntegrationOptions = (
  eventIntgConfig: IntegrationOpts,
  destinationsIntgConfig: IntegrationOpts,
): IntegrationOpts =>
  Object.keys(eventIntgConfig)
    .filter(intgName => eventIntgConfig[intgName] !== true || !destinationsIntgConfig[intgName])
    .reduce((obj: IntegrationOpts, key: string) => {
      const retVal = clone(obj);
      retVal[key] = eventIntgConfig[key];
      return retVal;
    }, {});

/**
 * Returns the event object with final integrations config
 * @param event RudderEvent object
 * @param state Application state
 * @returns Mutated event with final integrations config
 */
const getFinalEvent = (event: RudderEvent, state: ApplicationState) => {
  const finalEvent = clone(event);
  // Merge the destination specific integrations config with the event's integrations config
  // In general, the preference is given to the event's integrations config
  const integrationsConfig = state.nativeDestinations.integrationsConfig.value;
  const destinationsIntgConfig =
    event.integrations.All === false
      ? pick(
          Object.keys(integrationsConfig).filter(name => has(name, event.integrations)),
          integrationsConfig,
        )
      : integrationsConfig;
  const overriddenIntgOpts = getOverriddenIntegrationOptions(
    event.integrations,
    destinationsIntgConfig,
  );

  finalEvent.integrations = mergeDeepRight(destinationsIntgConfig, overriddenIntgOpts);
  return finalEvent;
};

const shouldBufferEventsForPreConsent = (state: ApplicationState): boolean =>
  state.consents.preConsent.value.enabled &&
  state.consents.preConsent.value.events?.delivery === 'buffer';

/**
 * Replaces the consent data of the events in data plane queue items with the current consent data
 * @param queueItems Data plane queue items
 */
const stampConsentOnQueueItems = (queueItems: { item: any }[]) => {
  const consentManagement = getConsentManagementContext();

  queueItems.forEach(queueItem => {
    // A batch item holds the data of several events
    const itemsData = Array.isArray(queueItem.item) ? queueItem.item : [queueItem.item];
    itemsData.forEach(itemData => {
      if (itemData?.event?.context?.consentManagement) {
        // eslint-disable-next-line no-param-reassign
        itemData.event.context.consentManagement = clone(consentManagement);
      }
    });
  });
};

export {
  getOverriddenIntegrationOptions,
  getFinalEvent,
  shouldBufferEventsForPreConsent,
  stampConsentOnQueueItems,
};
