/* eslint-disable class-methods-use-this */
import { NAME, DISPLAY_NAME } from './constants';
import Logger from '../../utils/logger';
import { isValidSriValue } from '../../utils/isValidSriValue';
import { getUrlHostname } from '../../utils/utils';
import { loadNativeSdk } from './nativeSdkLoader';

const logger = new Logger(DISPLAY_NAME);

class GoogleTagManager {
  constructor(config, analytics, destinationInfo) {
    if (analytics.logLevel) {
      logger.setLogLevel(analytics.logLevel);
    }
    this.analytics = analytics;
    this.containerID = config.containerID;
    this.name = NAME;
    this.serverUrl = config.serverUrl;
    const host = getUrlHostname(this.serverUrl);
    this.hasCustomerServerUrl = Boolean(
      this.serverUrl && host !== 'googletagmanager.com' && host !== 'www.googletagmanager.com',
    );
    this.serverUrlIntegrity =
      this.hasCustomerServerUrl && isValidSriValue(config.serverUrlIntegrity)
        ? config.serverUrlIntegrity
        : undefined;
    this.environmentID = config.environmentID;
    this.authorizationToken = config.authorizationToken;
    ({
      shouldApplyDeviceModeTransformation: this.shouldApplyDeviceModeTransformation,
      propagateEventsUntransformedOnError: this.propagateEventsUntransformedOnError,
      destinationId: this.destinationId,
    } = destinationInfo ?? {});
  }

  getVendorSdkPinSupport() {
    return this.hasCustomerServerUrl ? 'customer' : 'none';
  }

  init() {
    this.sdkScriptLoaded = false;
    loadNativeSdk(
      this.containerID,
      this.serverUrl,
      this.environmentID,
      this.authorizationToken,
      this.serverUrlIntegrity,
      this.serverUrlIntegrity
        ? () => {
            this.sdkScriptLoaded = true;
          }
        : undefined,
    );
  }

  isLoaded() {
    return !!(window.dataLayer && Array.prototype.push !== window.dataLayer.push);
  }

  sendToGTMDatalayer(props) {
    window.dataLayer.push(props);
  }

  isReady() {
    return this.serverUrlIntegrity ? this.sdkScriptLoaded && this.isLoaded() : this.isLoaded();
  }

  identify(rudderElement) {
    // set the traits to the datalayer and put everything under the key traits
    // keeping it under the traits key as destructing might conflict with `message.properties`
    const rudderMessage = rudderElement.message;
    const props = { traits: rudderMessage.context.traits };
    this.sendToGTMDatalayer(props);
  }

  track(rudderElement) {
    const rudderMessage = rudderElement.message;
    const props = {
      event: rudderMessage.event,
      userId: rudderMessage.userId,
      anonymousId: rudderMessage.anonymousId,
      // set the traits as well if there is any
      // it'll be null/undefined before identify call is made
      traits: rudderMessage.context.traits,
      ...rudderMessage.properties,
      messageId: rudderMessage.messageId,
    };
    this.sendToGTMDatalayer(props);
  }

  page(rudderElement) {
    const rudderMessage = rudderElement.message;
    const pageName = rudderMessage.name;
    const pageCategory = rudderMessage.properties ? rudderMessage.properties.category : undefined;

    let eventName;

    if (pageName) {
      eventName = `Viewed ${pageName} page`;
    }

    if (pageCategory && pageName) {
      eventName = `Viewed ${pageCategory} ${pageName} page`;
    }
    if (!eventName) {
      eventName = 'Viewed a Page';
    }
    const props = {
      event: eventName,
      userId: rudderMessage.userId,
      anonymousId: rudderMessage.anonymousId,
      // set the traits as well if there is any
      // it'll be null/undefined before identify call is made
      traits: rudderMessage.context.traits,
      ...rudderMessage.properties,
      messageId: rudderMessage.messageId,
    };

    this.sendToGTMDatalayer(props);
  }
}

export default GoogleTagManager;
