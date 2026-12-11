# Patterns

> Recurring idioms specific to this repo (error handling, state management,
> retries, logging, DI, request lifecycle).
> Append-only. Agent-authored sections may optionally carry an HTML-comment tag
> (e.g., `<!-- pr:<id> -->`) identifying the writer/PR/run; human-authored
> sections are conventionally left untouched by automated runs.
> Every observed idiom includes a `file:line` reference.

## Core Runtime Patterns (RUD-2781)

<!-- linear:RUD-2781 -->

- Public API guards use `try/catch` with centralized dispatch (`dispatchErrorEvent`) so facade methods fail soft instead of throwing to callers (`packages/analytics-js/src/app/RudderAnalytics.ts::RudderAnalytics.load`).
- Lifecycle orchestration uses `@preact/signals-core` effects rather than imperative state machines; side effects subscribe to lifecycle and destination readiness transitions (`packages/analytics-js/src/components/core/Analytics.ts::Analytics.startLifecycle`, `packages/analytics-js/src/components/eventRepository/EventRepository.ts::EventRepository.init`).
- Internal services are composed in one place (`prepareInternalServices`) and injected into managers, giving lightweight DI without a framework container (`packages/analytics-js/src/components/core/Analytics.ts::Analytics.prepareInternalServices`).
- Event flow separates creation and transport: factory-built events are queued first, then queue plugins handle delivery/transform/retry (`packages/analytics-js/src/components/eventManager/EventManager.ts::EventManager.addEvent`, `packages/analytics-js/src/components/eventRepository/EventRepository.ts::EventRepository.enqueue`).
- Plugin calls prefer extension-point invocation (`invokeSingle`/`invokeMultiple`) to keep queue and destination behaviors swappable (`packages/analytics-js/src/services/PluginEngine/PluginEngine.ts::PluginEngine.invokeSingle`).
- Load-time buffering is a consistent behavior: preload snippet arrays and in-memory queues are drained after initialization to preserve call order (`packages/loading-scripts/src/index.ts:12`, `packages/analytics-js/src/components/core/Analytics.ts::Analytics.processDataInPreloadBuffer`).
- Legacy v1.1 still follows class-centric mutable state and explicit polling for integration readiness (`allModulesInitialized` Promise loop), unlike v3 reactive effects (`packages/analytics-v1.1/src/core/analytics.js::Analytics.allModulesInitialized`).

## SDK-5014 — Amplitude V2 Autocapture Config Boundaries

- Amplitude Browser SDK v2 autocapture config is assembled in `packages/analytics-js-integrations/src/integrations/Amplitude/browser.js:init()` using helper getters from `packages/analytics-js-integrations/src/integrations/Amplitude/utils.js`.
- The dedicated `pageViews` config key maps only to the Amplitude SDK `autocapture.pageViews` option; it intentionally does not affect Rudder `page()` translation gates such as `trackAllPages`, `trackCategorizedPages`, or `trackNamedPages`.

## AI-1258 — Bing Ads Event ID Deduplication Tests

- For Bing Ads event deduplication, pair browser-level payload tests with direct utility tests for `getEventId` precedence/exclusion so the FacebookPixel-compatible resolution order (`traits.event_id` → `context.traits.event_id` → `properties.event_id` → `messageId`) remains explicit and easier to diagnose if regressions occur (`packages/analytics-js-integrations/__tests__/integrations/BingAds/browser.test.js`, `packages/analytics-js-integrations/__tests__/integrations/BingAds/utils.test.js`).

## ANA-123 — Sanity Suite SourceConfig Fixture Parity

- Sanity-suite sourceConfig fixtures must mirror live sourceConfig destination configs exactly except explicitly ignored fields; Amplitude web device-mode fixture configs include flattened `config.sdkVersion: 1` after `config.residencyServer` in `packages/sanity-suite/__fixtures__/sourceConfig1.json` and `packages/sanity-suite/__fixtures__/sourceConfigDMT1.json`.

## INT-6620 — DCM Floodlight Per-Event Fallbacks

- DCM Floodlight device-mode per-event `floodlightActivityTag`, `floodlightGroupTag`, and `floodlightCountingMethod` should be treated as absent when blank or whitespace-only, then resolved independently with `?.trim() ||` the destination-level default (`packages/analytics-js-integrations/src/integrations/DCMFloodlight/browser.js`).
- Per-track DCM Floodlight overrides should remain local values passed through the track flow rather than being written to `this.*`, so a persistent SPA integration instance does not carry one event's tags or counting method into later events (`packages/analytics-js-integrations/src/integrations/DCMFloodlight/browser.js`).
- Resolve and trim DCM Floodlight activity/group tags inside `track()`, validate the resolved local tags there, and keep `trackWithGtag()`/`trackWithIframe()` as consumers of already-resolved values instead of duplicating tag validation in those transport helpers (`packages/analytics-js-integrations/src/integrations/DCMFloodlight/browser.js`).

## INT-6982 — Google Ads Enhanced Conversions Identify Match Keys

- Google Ads device-mode Enhanced Conversions identify validation in `packages/analytics-js-integrations/src/integrations/GoogleAds/browser.js` accepts non-empty traits when either `traits.email` is truthy or the complete address match-key group (`firstName`, `lastName`, `postalCode`, `country`) is truthy; `phone` is optional and is passed through by `generateUserDataPayload` when available.
- Empty or missing traits continue to use the existing `Traits are mandatory for identify call` rejection path; non-empty traits without email/full-address log `Either email or full address (firstName, lastName, postalCode, country) is required for identify call`.

## INT-7067 — OpenAI Ads Measurement Pixel Handling

- OpenAI Ads device-mode does not read or forward the `__obref` cookie, `traits.obref`, or `context.traits.obref` from SDK code; the Measurement Pixel owns browser attribution cookies and CAPI-only `obref` handling stays out of the pixel integration (`packages/analytics-js-integrations/src/integrations/OpenAIAds/browser.js`).
- OpenAI Ads device-mode user clearing is integration-local: track the current user ID inside the destination, detect user ID changes or logout before `identify`/`track`/`page` (the web SDKs have no `screen` API, so device-mode integrations must not define one), clear stored Measurement Pixel user state with `window.oaiq("init", { pixelId, user: {} })`, then repopulate when new user data exists; reinitializing with only `{ pixelId }` does not clear vendor-side user state (`packages/analytics-js-integrations/src/integrations/OpenAIAds/browser.js`).
- OpenAI Ads SDK device-mode event payload logic stays pixel-specific: require configured `eventMapping` rows instead of falling back to exact standard names; leave browser attribution fields such as `source_url`, `action_source`, and `oppref` to the pixel/server-side paths; put only documented pixel event-data fields in `eventData` (`type`, `amount`, `currency`, `contents`, `plan_id`); send `event_id` / `custom_event_name` / `opt_out` in event options; normalize mapped user fields to singular scalar pixel user fields; and let the native destination queue handle track allow/deny filtering before integration invocation (`packages/analytics-js-integrations/src/integrations/OpenAIAds/browser.js`, `packages/analytics-js-plugins/src/nativeDestinationQueue/utilities.ts`).
- OpenAI Ads event-data handling should emit default currency only when an amount is present and include `plan_id` for `plan_enrollment` and custom events where the pixel payload supports it (`packages/analytics-js-integrations/src/integrations/OpenAIAds/browser.js`).

## INT-7126 — OpenAI Ads Page Event Fallback

- OpenAI Ads device-mode `page` events intentionally fall back to `{ eventName: 'page_viewed', dataType: EVENT_DATA_SHAPES.page_viewed }` in `resolveEvent` when `message.name` is missing or absent from `eventMappingIndex`; configured page mapping rows still take precedence, while `track` events continue to error on missing or unmapped source keys (`packages/analytics-js-integrations/src/integrations/OpenAIAds/utils.js::resolveEvent`).

## INT-7435 — OpenAI Ads Pre-Hashed Pixel User Data

- OpenAI Ads Measurement Pixel user hashing defaults `isHashRequired` to `true`. When disabled, customer-supplied values for the five `*_sha256` fields must pass the case-insensitive 64-character SHA-256 hex gate and are forwarded lowercase; plaintext is logged and dropped. Use `getDefinedTraits().userIdOnly` to distinguish customer user IDs from `anonymousId` fallbacks: a non-hex anonymous ID remains auto-hashed, while an already-hex anonymous ID passes through lowercase (`packages/analytics-js-integrations/src/integrations/OpenAIAds/utils.js`).

## RUD-3124 — MoEngage Web Data-Center Resolution

- MoEngage web device mode maps canonical control-plane regions `US`, `EU`, `IND`, `US-DC-04`, `SGP-DC-05`, and `IDN-DC-06` to `dc_1` through `dc_6`; empty regions silently retain the legacy `dc_1` fallback, while non-empty unknown regions warn and then default to `dc_1` (`packages/analytics-js-integrations/src/integrations/MoEngage/utils.js`).
- The unknown-region warning uses a module-local `Logger(DISPLAY_NAME)` explicitly set to `WARN`, because the legacy logger defaults to `ERROR` and would otherwise suppress `warn()`; this preserves the existing `calculateMoeDataCenter(region)` call signature (`packages/analytics-js-integrations/src/integrations/MoEngage/utils.js`).
- Guard lookup-table reads with `Object.prototype.hasOwnProperty.call(...)` so inherited property names are handled as unknown regions rather than returned as invalid native-loader data-center values (`packages/analytics-js-integrations/src/integrations/MoEngage/utils.js`).

## INT-7215 — Facebook Pixel Scoped PageView

- Facebook Pixel device-mode `page()` must scope `PageView` to the configured pixel with `window.fbq('trackSingle', this.pixelId, 'PageView', properties, { eventID })`; plain `fbq('track', ...)` broadcasts to every Meta pixel initialized on the page. Regression coverage should assert the complete call, including pixel ID, unchanged properties, and derived event ID (`packages/analytics-js-integrations/src/integrations/FacebookPixel/browser.js`, `packages/analytics-js-integrations/__tests__/integrations/FacebookPixel/browser.test.js`).

## SDK-5671 — CleverTap Preloaded Global Normalization

- CleverTap device-mode initialization preserves object-valued preload queues, but resets a truthy primitive `window.clevertap` (such as a string, number, or boolean) to `{}` before adding queue properties; a loaded SDK object is still reset through the existing `getAccountID` path, while function-valued globals keep their queues (`packages/analytics-js-integrations/src/integrations/Clevertap/browser.js`, `packages/analytics-js-integrations/__tests__/integrations/Clevertap/browser.test.js`).

## INT-7311 — Sentry CDN Loading

- Load the versioned Sentry 7.120.4 ES5 bundle before its matching ES5 RewriteFrames add-on. Only load the add-on for non-empty include paths. The add-on exposes the `window.Sentry.rewriteFramesIntegration` factory.
- Wait for the managed scripts to load before initializing Sentry. Initialize once per destination instance. Use `parentNode.removeChild` to replace stale or failed scripts because IE11 lacks `Element.remove`.
- Pin both vendor artifacts with the SHA-384 values from Sentry's release registry. Project-specific loader URLs cannot be derived from the existing DSN-only configuration.

## SDK-7363 — Customer URL Integrity and Strict Eligibility

- Customer pin support depends on the effective customer URL, independently of optional SRI. GA4, GA4 V2, and Google Ads classify Google's default host (`https://www.googletagmanager.com`, optionally `/gtag/js`, ignoring trailing slashes) as `'none'`; other non-empty customer URLs classify as `'customer'` (`packages/analytics-js-integrations/src/integrations/GA4/browser.js`, `packages/analytics-js-integrations/src/integrations/GoogleAds/browser.js`).
- Adobe Analytics selects its normal or heartbeat proxy using `heartbeatTrackingServerUrl`; only the selected proxy URL determines customer support. Matomo qualifies only a supplied `premiseUrl` in premise mode; cloud mode stays `'none'`. PostHog checks the customer-set `yourInstance` before fallback to `app.posthog.com` (`packages/analytics-js-integrations/src/integrations/AdobeAnalytics/browser.js`, `packages/analytics-js-integrations/src/integrations/Matomo/browser.js`, `packages/analytics-js-integrations/src/integrations/Posthog/browser.js`).
- Explicit vendor-host URLs do not count as customer-controlled script locations even with SRI: PostHog excludes `posthog.com` and every `.posthog.com` subdomain, and GTM excludes `googletagmanager.com` and `www.googletagmanager.com`. Compare parsed hostnames rather than URL strings when determining `'customer'` support; only proxy or self-hosted URLs qualify (`packages/analytics-js-integrations/src/integrations/Posthog/browser.js`, `packages/analytics-js-integrations/src/integrations/GoogleTagManager/browser.js`).
- Post Affiliate Pro likewise treats `url` on `postaffiliatepro.com` or any `.postaffiliatepro.com` subdomain as vendor-owned `'none'` and ignores `urlIntegrity` for those loads. Compare parsed hostnames so casing and paths do not matter; a proxy hostname such as `postaffiliatepro.com.proxy.example` remains `'customer'` and can use validated optional SRI (`packages/analytics-js-integrations/src/integrations/PostAffiliatePro/browser.js`).
- GA4/GA4 V2, Google Ads, GTM, and PostHog must ignore even a valid configured integrity value when their effective script URL is vendor-owned (`'none'` support); floating vendor scripts on those hosts can change without notice. Apply optional SRI only to script URLs classified as `'customer'` (`packages/analytics-js-integrations/src/integrations/GA4/browser.js`, `packages/analytics-js-integrations/src/integrations/GoogleAds/browser.js`, `packages/analytics-js-integrations/src/integrations/GoogleTagManager/browser.js`, `packages/analytics-js-integrations/src/integrations/Posthog/browser.js`).
- `isValidSriValue` accepts one to five space-separated SHA-384 tokens. A valid optional hash sets integrity and anonymous CORS on the loaded script; a missing or invalid hash leaves script loading unchanged and never changes customer pin support (`packages/analytics-js-integrations/src/utils/isValidSriValue.js`, `packages/analytics-js-integrations/src/integrations/GoogleTagManager/browser.js`).
- For destinations using the shared `ScriptLoader`, passing an optional `integrity` option even when undefined preserves script behavior: the loader adds integrity and anonymous CORS only for a truthy value. Destinations with their own script loaders receive prevalidated integrity from the integration constructor (`packages/analytics-js-legacy-utilities/src/ScriptLoader.js`, `packages/analytics-js-integrations/src/integrations/AdobeAnalytics/browser.js`).
- In the installed Jest jsdom, assigning `HTMLScriptElement.integrity` does not reflect into `hasAttribute('integrity')`. Assert the script's `integrity` property and `crossOrigin` attribute rather than changing production loaders to use `setAttribute` solely for a test (`packages/analytics-js-integrations/__tests__/vendorSdkPinSupport.test.js`, `packages/analytics-js-legacy-utilities/src/ScriptLoader.js`).
- Test URL-to-`'customer'` classification across absent, invalid, and valid hashes in the integrations package, and `'customer'`/`'none'` strict-mode gating in the plugins package's existing policy tests. Importing an integration's source directly into plugins tests crosses the plugins composite TypeScript project boundary and triggers TS6307 (`packages/analytics-js-integrations/__tests__/vendorSdkPinSupport.test.js`, `packages/analytics-js-plugins/__tests__/deviceModeDestinations/vendorSdkVersionPolicy.test.ts`).

## SDK-7538 — Matomo Readiness and Settings

- Matomo device-mode `isReady()` uses `isLoaded()` as the readiness condition for both cloud and premise modes: the native SDK replaces the array-backed `window._paq.push` with its own method. Before load it returns false; after load it pushes enabled dashboard settings and returns true. V3 stops polling once ready, and v1.1 calls it once during replay, so no per-instance settings guard is needed (`packages/analytics-js-integrations/src/integrations/Matomo/browser.js:70-130`).
- For Matomo readiness regression tests, place `matomoVersion` and `premiseUrl` in `config` rather than `destinationInfo`, simulate native load by replacing `window._paq.push` with `jest.fn()`, and verify one successful readiness call pushes enabled settings once and in order (`packages/analytics-js-integrations/__tests__/integrations/Matomo/browser.test.js`).
