/* eslint-disable @typescript-eslint/naming-convention */
/* eslint-disable no-undef */
/* eslint-disable no-underscore-dangle */
/* eslint-disable class-methods-use-this */
/* eslint-disable camelcase */
import { NAME, DISPLAY_NAME, DEFAULT_CONFIG } from './constants';
import Logger from '../../utils/logger';
import { getDestinationOptions, sanitizeName, sanitizeAttributes } from './utils';
import { loadNativeSdk } from './nativeSdkLoader';

const logger = new Logger(DISPLAY_NAME);

class Wingify {
  constructor(config, analytics, destinationInfo) {
    if (analytics.logLevel) {
      logger.setLogLevel(analytics.logLevel);
    }
    this.analytics = analytics;
    const destinationConfig = { ...DEFAULT_CONFIG, ...config };
    this.config = destinationConfig;
    this.accountId = destinationConfig.accountId;
    this.settingsTolerance = destinationConfig.settingsTolerance;
    this.isSPA = destinationConfig.isSPA;
    this.libraryTolerance = destinationConfig.libraryTolerance;
    this.loadSmartCode = destinationConfig.loadSmartCode !== false;
    this.sendExperimentTrack = destinationConfig.sendExperimentTrack;
    this.sendExperimentIdentify = destinationConfig.sendExperimentIdentify;
    this.name = NAME;
    ({
      shouldApplyDeviceModeTransformation: this.shouldApplyDeviceModeTransformation,
      propagateEventsUntransformedOnError: this.propagateEventsUntransformedOnError,
      destinationId: this.destinationId,
    } = destinationInfo ?? {});
  }

  shouldLoadSmartCode() {
    if (!this.loadSmartCode || this.analytics?.loadIntegration === false) {
      return false;
    }

    const options = getDestinationOptions(this.analytics?.loadOnlyIntegrations);
    // { All: true } has no Wingify key. { Wingify: true } is a boolean.
    if (options == null || typeof options !== 'object') {
      return options !== false;
    }

    return options.loadIntegration !== false;
  }

  init() {
    if (this.shouldLoadSmartCode()) {
      loadNativeSdk(this.accountId, this.settingsTolerance);
    } else {
      logger.info('SmartCode loading is disabled');
    }

    window.Wingify = window.Wingify || [];
    window.Wingify.event =
      window.Wingify.event ||
      function (...args) {
        window.Wingify.push(['event', ...args]);
      };

    window.Wingify.visitor =
      window.Wingify.visitor ||
      function (...args) {
        window.Wingify.push(['visitor', ...args]);
      };

    if (this.sendExperimentTrack || this.sendExperimentIdentify) {
      this.experimentViewed();
    }
  }

  isLoaded() {
    return this.isReady();
  }

  isReady() {
    // Export-only mode still accepts events. They wait on window.Wingify
    // until the customer's own SmartCode drains the queue.
    if (!this.shouldLoadSmartCode()) {
      return true;
    }
    return !!window._wingify_code;
  }

  experimentViewed() {
    window.Wingify = window.Wingify || [];
    window.Wingify.push([
      'onVariationApplied',
      data => {
        if (!data) {
          return;
        }
        const expId = data[1];
        const variationId = data[2];
        const experiment = window.Wingify?.campaigns?.[expId];
        const variationName = experiment?.comb_n?.[variationId];

        if (
          typeof variationName === 'undefined' ||
          ['VISUAL_AB', 'VISUAL', 'SPLIT_URL', 'SURVEY'].indexOf(experiment?.type) === -1
        ) {
          return;
        }

        logger.info('experiment id:', expId, 'Variation Name:', variationName);
        try {
          if (this.sendExperimentTrack) {
            this.analytics.track('Experiment Viewed', {
              experimentId: expId,
              variationName,
              CampaignName: experiment.name,
              VariationId: variationId,
            });
          }
        } catch (error) {
          logger.error('experimentViewed', error);
        }
        try {
          if (this.sendExperimentIdentify) {
            this.analytics.identify({
              [`Experiment: ${expId}`]: variationName,
            });
          }
        } catch (error) {
          logger.error('experimentViewed', error);
        }
      },
    ]);
  }

  identify(rudderElement) {
    const { message } = rudderElement;
    const payload = message.context?.traits ?? message.traits ?? {};
    const formattedAttributes = sanitizeAttributes(payload);

    window.Wingify.visitor(formattedAttributes, { source: 'rudderstack' });
  }

  track(rudderElement) {
    const eventName = rudderElement.message.event?.trim();
    if (!eventName) {
      logger.error('[WINGIFY] track:: event name is required');
      return;
    }
    const properties = rudderElement.message?.properties || {};
    window.Wingify = window.Wingify || [];
    const sanitizedEventName = sanitizeName(eventName);
    logger.debug(`[WINGIFY] eventName: ${sanitizedEventName}`);
    window.Wingify.event(sanitizedEventName, properties, {
      source: 'rudderstack',
      ogName: eventName,
    });
  }
}

export default Wingify;
