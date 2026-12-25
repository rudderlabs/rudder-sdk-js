import type { IntegrationOpts } from '@rudderstack/analytics-js-common/types/Integration';
import { clone, has, pick } from 'ramda';
import { mergeDeepRight } from '@rudderstack/analytics-js-common/utilities/object';
import { removeDuplicateSlashes } from '@rudderstack/analytics-js-common/utilities/url';
import type { ApplicationState } from '@rudderstack/analytics-js-common/types/ApplicationState';
import type { RudderEvent } from '@rudderstack/analytics-js-common/types/Event';
import type { IHttpClient } from '@rudderstack/analytics-js-common/types/HttpClient';
import type { ILogger } from '@rudderstack/analytics-js-common/types/Logger';
import { CONFIG_MANAGER } from '@rudderstack/analytics-js-common/constants/loggerContexts';
import { CONNECTION_WARM_UP_ERROR } from '../../constants/logMessages';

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
 * Starts the connection and the CORS preflights early, so they're usually ready for the first event.
 * The server adds the delay of a request to the event timestamps, so a slow first request
 * could make the first event appear after later ones.
 * @param state Application state
 * @param httpClient HTTP client instance
 * @param logger Logger instance
 */
const warmUpDataPlaneConnection = (
  state: ApplicationState,
  httpClient: IHttpClient,
  logger: ILogger,
): void => {
  // Beacons need no preflight and don't share the connections of these requests
  if (
    state.loadOptions.value.warmUpConnection === false ||
    state.dataPlaneEvents.eventsQueuePluginName.value !== 'XhrQueue'
  ) {
    return;
  }

  const endpoints =
    state.loadOptions.value.queueOptions?.batch?.enabled === true
      ? ['batch']
      : ['page', 'track', 'identify'];

  const dataPlaneUrl = new URL(state.lifecycle.activeDataplaneUrl.value as string);
  let isFailureLogged = false;

  endpoints.forEach(endpoint => {
    httpClient.getAsyncData({
      // The same URL as the XhrQueue plugin builds for an event
      url: new URL(removeDuplicateSlashes(`${dataPlaneUrl.pathname}/v1/${endpoint}`), dataPlaneUrl)
        .href,
      options: {
        method: 'HEAD',
        // Browsers reuse a preflight only for the same header names, so keep these in sync with
        // the ones the XhrQueue plugin adds to an event. The values don't matter.
        headers: { AnonymousId: '-', SentAt: '-' },
      },
      isRawResponse: true,
      callback: response => {
        // Browsers show failed requests in the console, and the SDK can't prevent that
        if (response === undefined && !isFailureLogged) {
          isFailureLogged = true;
          logger.error(CONNECTION_WARM_UP_ERROR(CONFIG_MANAGER));
        }
      },
    });
  });
};

export {
  getOverriddenIntegrationOptions,
  getFinalEvent,
  shouldBufferEventsForPreConsent,
  warmUpDataPlaneConnection,
};
