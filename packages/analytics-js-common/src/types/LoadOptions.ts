/* eslint-disable sonarjs/deprecation */
import type { LogLevel } from './Logger';
import type { Nullable } from './Nullable';
import type { PluginName } from './PluginsManager';
import type { IntegrationOpts, VendorSdkVersionPolicy } from './Integration';
import type { ApiOptions } from './EventApi';
import type { ConsentManagementOptions } from './Consent';
import type { ApiObject } from './ApiObject';
import type { StorageOpts, CookieSameSite } from './Storage';
import type { InputCustomContext } from './CustomContext';

export type UaChTrackLevel = 'none' | 'default' | 'full';

/**
 * Represents the options parameter for anonymousId
 */
export type AnonymousIdOptions = {
  autoCapture?: {
    enabled?: boolean;
    source?: string;
  };
};

export type SessionCutOffOptions = {
  enabled: boolean;
  duration?: number;
};

export type SessionOpts = {
  autoTrack?: boolean; // Defaults to true
  timeout?: number; // Defaults to 30 minutes
  cutOff?: SessionCutOffOptions; // Disabled by default
};

export type EventMapping = {
  from: string;
  to: string;
};

export type Conversion = {
  conversionLabel: string;
  name: string;
};

export type EventFilteringOption = 'disable' | 'whitelistedEvents' | 'blacklistedEvents';

/**
 * Represents the beacon queue options parameter in loadOptions type
 */
export type BeaconQueueOpts = {
  // Maximum number of events in storage
  maxItems?: number;
  // Time in milliseconds to flush the queue automatically
  flushQueueInterval?: number;
  // Path for beacon batch delivery, defaults to /beacon/v1/batch
  deliveryPath?: string;
};

export type EventsTransportMode = 'xhr' | 'beacon';

export type BatchOpts = {
  // Whether to enable batching
  enabled: boolean;
  // Maximum number of events in a batch
  maxItems?: number;
  // Maximum size of a batch request in bytes
  maxSize?: number;
  // Time in milliseconds to flush the queue automatically
  flushInterval?: number;
};

/**
 * Represents the queue options parameter in loadOptions type
 */
export type QueueOpts = {
  // Upper cap on the retry delay in ms; the jittered delay never exceeds it
  maxRetryDelay?: number;
  // Delay in ms before the first retry
  minRetryDelay?: number;
  // Exponential base
  backoffFactor?: number;
  // Fraction (0-1) of random +/- deviation on the delay; out-of-range is clamped, NaN uses the default
  backoffJitter?: number;
  // Maximum number of retries; 0 disables retries
  maxAttempts?: number;
  // Maximum number of events/events batch in storage. With `sequentialDelivery`, the maximum number of waiting events
  maxItems?: number;
  // Whether to deliver the events in order, one request at a time. Off by default. Ignored if the events are sent using the Beacon API
  sequentialDelivery?: boolean;
  // Options for batched requests
  batch?: BatchOpts;
  // The scale factor applied to the default timer values
  timerScaleFactor?: number;
};

/**
 * Represents the destinations queue options parameter in loadOptions type
 */
export type DestinationsQueueOpts = {
  maxItems?: number;
};

/**
 * Represents the device-mode transformation queue options parameter in loadOptions type
 */
export type TransformationQueueOpts = {
  // Options for batched transformation requests (opt-in, disabled by default)
  batch?: BatchOpts;
};

export type OnLoadedCallback = (analytics: any) => void;

export type DeliveryType = 'immediate' | 'buffer';

/**
 * @deprecated Use the `storage` load API option to control what is persisted before consent is given. It will be removed in the next major version.
 */
export type StorageStrategy = 'none' | 'session' | 'anonymousId';

export type PreConsentStorageOptions = {
  /**
   * Applies the `storage` load API option during the pre-consent phase, taking precedence over
   * `strategy`. When it is not enabled, `strategy` decides what is persisted instead, and with
   * neither of them nothing is persisted before consent is given. Defaults to false.
   */
  enabled?: boolean;
  /**
   * Only applies when `enabled` is not set. Defaults to persisting nothing.
   * @deprecated Enable `storage` in the pre-consent options and use the `storage` load API option instead. It will be removed in the next major version.
   */
  strategy?: StorageStrategy;
};

export type PreConsentEventsOptions = {
  delivery: DeliveryType;
};

export type PreConsentOptions = {
  enabled: boolean;
  storage?: PreConsentStorageOptions;
  events?: PreConsentEventsOptions;
};

export enum PageLifecycleEvents {
  UNLOADED = 'Page Unloaded',
}

export type PageLifecycleOptions = {
  enabled: boolean; // default false
  events?: PageLifecycleEvents[];
  options?: ApiOptions;
};

export type AutoTrackOptions = {
  enabled?: boolean; // default false
  options?: ApiOptions;
  pageLifecycle?: PageLifecycleOptions;
};

/**
 * Represents the source configuration override options for destinations
 */
export type SourceConfigurationOverrideDestination = {
  id: string;
  enabled?: boolean;
  config?: Record<string, any>;
};

export type SourceConfigurationOverride = {
  destinations: SourceConfigurationOverrideDestination[];
};

/**
 * Opt-in evidence for agent-traffic classification (AgentEvidence plugin, beta).
 * A content-free summary of click and key timing and a low-entropy environment block,
 * attached to data-plane events only. The lite builds do not include the plugin.
 */
export type AgentEvidenceOptions = {
  enabled?: boolean; // defaults to false
};

/**
 * Represents the options parameter in the load API
 */
export type LoadOptions = {
  context?: InputCustomContext;
  logLevel?: LogLevel; // defaults to ERROR
  integrations?: IntegrationOpts; // defaults to { All : true }
  /** Load-only policy: strict skips unsupported vendor SDKs; otherwise pinned by default. */
  vendorSdkVersionPolicy?: VendorSdkVersionPolicy;
  configUrl?: string; // defaults to https://api.rudderstack.com
  queueOptions?: QueueOpts; // defaults to { maxRetryDelay: 540000, minRetryDelay: 1000, backoffFactor: 2, backoffJitter: 0.2, maxAttempts: 30 (~3h of retries), maxItems: 100 (1000 with sequentialDelivery) }
  loadIntegration?: boolean; // defaults to true.
  sessions?: SessionOpts;
  secureCookie?: boolean; // defaults to false.
  destSDKBaseURL?: string; // defaults to https://cdn.rudderlabs.com/latest/v3/modern/js-integrations
  pluginsSDKBaseURL?: string; // defaults to https://cdn.rudderlabs.com/latest/v3/modern/plugins
  useBeacon?: boolean; // defaults to false.
  beaconQueueOptions?: BeaconQueueOpts;
  destinationsQueueOptions?: DestinationsQueueOpts;
  transformationQueueOptions?: TransformationQueueOpts;
  anonymousIdOptions?: AnonymousIdOptions;
  setCookieDomain?: string; // defaults to current domain.
  sameSiteCookie?: CookieSameSite; // defaults to Lax.
  /**
   * @deprecated Ignored. Integrations load from the folder matching the SDK version, unless `destSDKBaseURL` points to a path other than `.../v3/<build>/js-integrations`. Kept only so existing code compiles; it will be removed in the next major version.
   */
  lockIntegrationsVersion?: boolean;
  /**
   * @deprecated Ignored. Plugins load from the folder matching the SDK version, unless `pluginsSDKBaseURL` points to a path other than `.../v3/<build>/plugins`. Kept only so existing code compiles; it will be removed in the next major version.
   */
  lockPluginsVersion?: boolean;
  polyfillIfRequired?: boolean; // defaults to true. Controls whether the SDK should polyfill unsupported browser API's if they are detected as missing. Legacy build only
  onLoaded?: OnLoadedCallback;
  uaChTrackLevel?: UaChTrackLevel;
  // TODO: define type for sourceConfig once the trimmed response is implemented
  getSourceConfig?: () => string | ApiObject | Promise<ApiObject> | Promise<string>;
  sendAdblockPage?: boolean;
  sendAdblockPageOptions?: ApiOptions;
  plugins?: Nullable<PluginName[]>;
  polyfillURL?: string; // Legacy build only; the modern build never loads polyfills
  useGlobalIntegrationsConfigInEvents?: boolean;
  bufferDataPlaneEventsUntilReady?: boolean;
  dataPlaneEventsBufferTimeout?: number;
  storage?: StorageOpts;
  preConsent?: PreConsentOptions;
  // transport mechanism to be used for sending batched requests
  transportMode?: EventsTransportMode; // Unused for now. This will deprecate the useBeacon and beaconQueueOptions
  consentManagement?: ConsentManagementOptions;
  agentEvidence?: AgentEvidenceOptions;
  sameDomainCookiesOnly?: boolean;
  externalAnonymousIdCookieName?: string;
  useServerSideCookies?: boolean;
  dataServiceEndpoint?: string;
  autoTrack?: AutoTrackOptions;
  sourceConfigurationOverride?: SourceConfigurationOverride;
};
