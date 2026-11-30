# Contributing to RudderStack

Thanks for taking the time and for your help in improving this project!

## Table of contents

- [**RudderStack Contributor Agreement**](#rudderstack-contributor-agreement)
- [**Contribute to this project**](#contribute-to-this-project)
- [**Adding your own integrations**](#adding-your-own-integrations)
- [**Committing**](#committing)
- [**Installing and setting up RudderStack**](#installing-and-setting-up-rudderstack)
- [**Getting help**](#getting-help)
- [**Guide to develop your first RudderStack integration**](#guide-to-develop-your-first-rudderstack-integration)

## RudderStack Contributor Agreement

To contribute to this project, we need you to sign the [**Contributor License Agreement (“CLA”)**][CLA] for the first commit you make. By agreeing to the [**CLA**][CLA] we can add you to list of approved contributors and review the changes proposed by you.

## Contribute to this project

If you encounter a bug or have any suggestion for improving this project, you can [**submit an issue**](https://github.com/rudderlabs/rudder-sdk-js/issues/new) describing your proposed change. Alternatively, you can propose a change by making a pull request and tagging our team members.

For more information on the different ways in which you can contribute to RudderStack, you can chat with us on our [**Slack**](https://rudderstack.com/join-rudderstack-slack-community/) channel.

## Adding your own integrations

One way you can contribute to this project is by adding integrations of your choice for sending the data through their respective web (JavaScript) SDKs.

### How to build the SDK

- Look for run scripts in the `package.json` file for getting the builds. The builds are updated in the `dist` directory of corresponding package directories. Among the others, some of the important ones are:

  - `npm run build:browser:modern`: This outputs **dist/cdn/modern** folder that contains the CDN package contents.
  - `npm run build:npm:modern`: This outputs **dist/npm/modern** folder that contains the NPM package contents.
  - `npm run build:integrations`: This outputs **dist/cdn/legacy** and **dist/cdn/modern** folders that contains the integration SDKs.

> We use **rollup** to build our SDKs. Each package directory contains the configuration for it in `rollup.config.mjs`.

## npm release and rollback operations

Production and beta packages publish through npm trusted publishing (OIDC) in `deploy-npm.yml`; CI does not deprecate versions. After a release, an npm maintainer should log in on their own machine (`npm login` with their own account and 2FA; never use a repository credential), then:

- Deprecate the legacy package when appropriate: `npm deprecate rudder-sdk-js "This package is deprecated and no longer maintained. Please migrate to @rudderstack/analytics-js: https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/migration-guide/."`
- Review beta versions with `npm view <package> versions --json`; versions matching `-beta.pr.<PR_NUMBER>.<SHA>` from closed PRs may be deprecated individually after checking the PR status: `npm deprecate '<package>@<exact-beta-version>' 'This beta version is no longer valid. Use the latest version of the package.'` Do this for all four published packages, not open PRs.
- After a rollback, deprecate the bad SDK version manually: `npm deprecate '@rudderstack/analytics-js@<bad-version>' 'We have identified issues with this version. Please switch to <safe-version> or the latest version if available.'` Confirm the versions in the registry first. A deprecation does **not** move `latest`.

For a rollback, dispatch `rollback.yml` from a safe `v*` tag whose package manifests contain the versions to restore. The CDN rollback and npm `latest` retag run separately; the retag job needs npm 11.21.0+ and a GitHub-hosted runner with OIDC, and failures prevent the rollback success notification while CDN E2E still runs. An npm org owner must retain the existing publish-enabled `deploy-npm.yml` trusted publishers and add a **publish-disabled, dist-tag-enabled** `rollback.yml` trusted publisher for **each** of `@rudderstack/analytics-js`, `@rudderstack/analytics-js-service-worker`, `@rudderstack/analytics-js-cookies`, and `rudder-sdk-js`. Record existing publisher configurations before changing them; they cannot be edited in place. Test new publishers promptly (unvalidated configurations may expire after two days) and confirm they remain active afterwards. To test without touching the CDN or `latest`, dispatch `rollback.yml` from `main` with `smoke_test: true`; it uses each package's published registry `latest` version (even if the `main` manifest version is not published yet), then creates, verifies, removes and re-verifies a unique temporary tag on all four packages. Smoke tests use a separate concurrency group and do not delay production CDN writes. Investigate and manually remove any temporary tags left behind by a failed/interrupted test.

**Older safe tags:** GitHub runs a dispatched rollback using the workflow *on that tag*. Tags made before the tokenless change still contain the former token-dependent rollback steps. Do not dispatch that old rollback expecting its npm retag to work after credential retirement. For each of the four package manifests at the safe tag, inspect the name and version (e.g. `git show <safe-tag>:packages/analytics-js/package.json`), then use your own npm login and 2FA to run `npm dist-tag add '<package>@<safe-version>' latest`; verify each one with `npm dist-tag ls <package>` or `npm view <package> dist-tags --json`. Confirm all four packages separately and record the results. CDN restoration from an older tag is a separate operation; if the old workflow is used for it, expect its token-dependent npm step to fail and coordinate the manual retag. Before retiring the token, **with “Require two-factor authentication and disallow tokens” enabled** on every package, first prove this manual fallback on all four packages by adding and removing a unique throwaway tag with the maintainer login, checking the registry after each action. If that is blocked, stop retirement until an independently authorized OIDC retag path for older safe tags has been implemented and tested on all four packages (without dispatching the old workflow).

An npm org owner must also verify that manual `npm deprecate` works with the final package settings. Only after the OIDC smoke test, manual fallback and deprecation checks pass should a repo admin delete the repository npm publishing secret and an npm org owner revoke the old token. Verify the next production and beta publishes have provenance and update the shared release and rollback runbooks outside this repository with these same steps.

## Committing

Please raise a pull request from your forked repository to the `develop` branch of the main repository.

We prefer squash commits so that all changes from a branch are committed to `develop` branch as a single commit. All pull requests are squashed when merged, but rebasing prior to merge gives you better control over the commit message.

## Installing and setting up RudderStack

To contribute to this project, you may need to install RudderStack on your machine. You can do so by following our [**docs**](https://rudderstack.com/docs/get-started/installing-and-setting-up-rudderstack) and set up RudderStack in no time.

## Getting help

For any questions, concerns, or queries, you can start by asking a question on our [**Slack**](https://rudderstack.com/join-rudderstack-slack-community/) channel.
<br><br>

----

# Guide to develop your first RudderStack integration

Before diving into RudderStack integration development, it's essential to understand the [RudderStack Event Specification](https://www.rudderstack.com/docs/event-spec/standard-events/). This specification serves as the foundation for collecting data in a consistent format and then transforming data for the target destinations. 

## Understanding connection modes - Cloud vs Device mode
RudderStack primarily supports two [connection modes](https://www.rudderstack.com/docs/destinations/rudderstack-connection-modes) - Cloud and Device mode. The development plan is different for both modes.

1. **Cloud Mode Integration**: Events are routed through the [RudderStack data plane](https://github.com/rudderlabs/rudder-server) in this mode. The [`rudder-transformer`](https://github.com/rudderlabs/rudder-transformer) is responsible to transform events data in this mode.
2. **Device Mode Integration**: Events are sent directly from the client to the destination in this mode. Depending upon the client where you are collecting events from, the respective RudderStack client SDK (e.g. `rudder-sdk-js` for the web client) is responsible to transform and deliver these events (using the destination SDK).

## Developing _cloud mode_ RudderStack integration

Follow the guide in [Contributing.md of the `rudder-transformer` repo](https://github.com/rudderlabs/rudder-transformer/blob/develop/CONTRIBUTING.md) as the `rudder-transformer` is responsible for the **cloud mode** transformation. Destination-specific guidance is under its _Building your first custom RudderStack destination integration_ section, which also covers mapping event data to a destination's data spec.

## Developing _device mode_ RudderStack integration

In this guide, we'll focus specifically on developing a destination integration in device mode integration type. Should you choose device mode integration over cloud mode integration? Following information should help you make the decision.

**Benefits of _device mode_ integrations**

* Device mode is useful when you need capabilities that can only be accessed natively via a destination's SDK, such as push notifications.
* It can also be faster and cheaper because events are delivered directly, without going through RudderStack servers.

**Disadvantages of _device mode_ integrations**

* Device mode integrations impact website performance negatively by adding third-party SDKs
* Makes it hard to collect **first-party** data
* Prone to ad blockers

If _device mode_ integration does not seem suitable, go ahead with the _cloud mode_ integration development instead and follow the [`rudder-transformer` contribution guide](https://github.com/rudderlabs/rudder-transformer/blob/develop/CONTRIBUTING.md) (see the same section noted above).

### 1. Setting up the development environment

```bash
# Clone the repository
git clone https://github.com/rudderlabs/rudder-sdk-js

# Setup the project
npm run setup

# To reset the project setup
npm run clean && npm cache clean --force && npm run setup
```

### 2. Understanding the code structure

The repository is a monorepo, with different packages under the `packages` directory.

* `analytics-js`: The main JavaScript SDK
* `analytics-js-integrations`: Hosts device mode integrations
* `analytics-js-plugins`: Optional features for the SDK
* `analytics-js-common`: Common code used by other packages

**Tooling:**

* Rollup: Bundles JavaScript code
* Babel: Transpiles code
* ESLint: Catches lint issues
* Jest: Unit test framework
* NX: Manages the monorepo and CI/CD
* Size Limit: Checks the sizes of final bundles

  Limits live in each package's `.size-limit` config and are owned by CODEOWNERS.
  When one needs raising, set it to at least **10% above the measured size**. A
  limit raised to just above the current size makes the next unrelated change
  fail the check, and the bundle then grows one bump at a time with nobody
  reviewing the trend.

### 3. Coding the essential components of the integration

> Before proceeding with the next steps, we recommend drafting a document outlining the requirements of your integration and relevant resources

#### Loading the vendor SDK

Pin vendor scripts and verify them with [Subresource Integrity](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity) so customer pages only run the vendor code we tested.

- Load an exact-version URL whenever the vendor offers one.
- Stay on the hostname the vendor documents and that the integration already uses, including redirect chains; never add a new hostname.
- For full pin support, export `VENDOR_SDK_PINNED_URL`, `VENDOR_SDK_INTEGRITY`, and `VENDOR_SDK_FLOATING_URL` from `constants.js`.
- Load pinned scripts through `ScriptLoader` with `integrity` and `crossOrigin: 'anonymous'`.
- Customers can enable strict mode globally with `rudderanalytics.load(KEY, URL, { vendorSdkVersionPolicy: 'strict' })`. Only `strict` is accepted; missing or invalid values use the pinned default, falling back to the existing URL when pinning is unsupported. Policies in integrations and consent options are ignored.
- Resolve the policy from `analytics.vendorSdkVersionPolicy` with `resolveVendorSdkVersionPolicy` from `packages/analytics-js-integrations/src/utils/vendorSdkVersionPolicy.js`. Keep the legacy URL branch for internal use, preserving any existing SRI.
- Implement the instance method `getVendorSdkPinSupport()` returning `'full'` for registered exact-version artifacts with SRI, `'no-script'` when no vendor script is injected, or `'customer'` when the customer supplied the vendor script URL or a part of it. Missing methods and `'none'`/undefined fail closed. Integrations own this knowledge; the plugin has no support map.
- Return `'customer'` when the customer supplied the vendor script URL or a part of it, including a URL on the default vendor host: non-empty `sdkBaseUrl` after removing trailing slashes for GA4/GA4_V2 and Google Ads; a non-empty string `nativeSdkUrl` for Appcues; truthy `customDomain` for Rockerbox; or defined `MIXPANEL_CUSTOM_LIB_URL` for Mixpanel. Unset settings return `'none'`; strict mode loads `'customer'` integrations without gating.
- Under `strict`, destinations with pin support `'none'` (including undeclared support) are skipped immediately before `init()`, after consent and bundle download. No vendor script is inserted, the destination is marked failed without a ready timeout, and the skip is logged without telemetry. Customer URLs with `'customer'` support are allowed. Custom integrations remain exempt.
- Compute the SHA-384 hash with `npm run vendor-sdk:hash -- <Integration>` for single-artifact integrations (for example, `-- Bugsnag`). For multiple artifacts, select the exact filename: `npm run vendor-sdk:hash -- Sentry/bundle.min.js`, `npm run vendor-sdk:hash -- Sentry/rewriteframes.min.js`, `npm run vendor-sdk:hash -- Amplitude/analytics-browser-1.9.1-min.js.gz`, or `npm run vendor-sdk:hash -- Amplitude/analytics-browser-2.32.0-min.js.gz`. An ambiguous integration name reports the available selectors. Verify all stored pins with `npm run vendor-sdk:hash -- --verify`.
- If the vendor offers no exact-version URL on its existing host or loads further unpinnable scripts, omit the method (fail-closed `'none'`) and explain why in the PR.
- Add a unit test asserting the pinned URL and integrity reach `ScriptLoader`.
- Keep the public docs in sync. The destination's page in [rudder-hugo](https://github.com/rudderlabs/rudder-hugo) lists the exact pinned URLs (or the vendor host when unpinned) for customers' Content Security Policies, and the [SDK hardening guide](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/sdk-hardening/) example uses the Bugsnag URL. When you add or change a pinned URL or the host an integration loads from, open the docs PR alongside the SDK PR and link the two.
- Every integration exporting pinned URL/integrity constants must implement the method returning `'full'`; `packages/analytics-js-integrations/__tests__/constants.test.ts` enforces this. The hash verifier discovers flat pinned constants and the existing Amplitude/Sentry artifacts, and rejects literal `'full'` methods without registered artifacts.

Your integration will require several key files:

**Constants definition**
> `packages/analytics-js-integrations/src/integrations/<DIR_NAME>/constants.js`

Start by creating a new folder under `packages/analytics-js-integrations/src/integrations/` for the new integration, named after its `DIR_NAME`.
The integration's `constants.js` must export:
   - `NAME`: The canonical integration name, imported from the auto-generated `packages/analytics-js-integrations/src/constants/Destinations.ts` file.
   - `DISPLAY_NAME`: The integration's display name, imported from the same auto-generated `Destinations.ts` file.
   - `DIR_NAME`: The name of the integration directory. Define it locally without special characters or spaces.
   - `CNameMapping`: A map from the destination name spellings and aliases used in the RudderStack dashboard to the canonical `NAME`.

For example, the Google Analytics integration defines its constants as follows:

```javascript
import { GA_NAME as NAME, GA_DISPLAY_NAME as DISPLAY_NAME } from '../../constants/Destinations';

const DIR_NAME = 'GA';

const CNameMapping = {
  [NAME]: NAME,
  'Google Analytics': NAME,
  GoogleAnalytics: NAME,
  'GOOGLE ANALYTICS': NAME,
  'google analytics': NAME,
};

export { NAME, CNameMapping, DISPLAY_NAME, DIR_NAME };
```

**Main integration code**
> `packages/analytics-js-integrations/src/integrations/<integration-name>/browser.js`

   ```javascript
   // browser.js structure
   class TestIntegrationOne {
     constructor(config, analytics, destinationInfo) {
       // initialization code
     }
     
     init() {
       // SDK initialization
     }
     
     // Core methods
     isLoaded() { /**Your destination SDK is loaded successfully**/}
     isReady() { /**At this point, you can start sending supported events to your destination e.g. track, identify, etc.**/ }
     
     // Event handling
     identify(rudderElement) {}
     track(rudderElement) {}
     page(rudderElement) {}
     alias(rudderElement) {}
     group(rudderElement) {}
   }
   ```

- `config` object contains the destination configuration settings.
   - You can refer to individual configuration settings using `config.<setting_name>`.
- `analytics` object is the RudderStack SDK instance. 
   - It supports all the standard methods like `track`, `identify`, `page`, etc. along with getter methods like `getAnonymousId`, `getUserId`, etc.
- `rudderElement` object is a wrapper around the actual standard RudderStack event object.
   ```json
   {
      "message": <Event payload>
   }
   ```

### 4. Building and testing

#### Build process

```bash
# For legacy build
npm run build:integration --environment INTG_NAME:TestIntegrationOne

# For modern build
npm run build:integration:modern --environment INTG_NAME:TestIntegrationOne
```

#### Testing setup

a. Serve the bundle from `packages/analytics-js-integrations`:

   ```bash
   npm run serve
   ```
   
   This serves `dist` at `http://localhost:3005` with CORS enabled. Your built integration is therefore at `http://localhost:3005/cdn/legacy/js-integrations`
   (or `.../cdn/modern/js-integrations` for a modern build).

b. Configure test environment:
   - Modify `packages/analytics-js/public/index.html` to mock source configuration data and point to the local integrations bundle.
      ```javascript
      rudderanalytics.load(writeKey, dataPlaneUrl, {
         destSDKBaseURL: 'http://localhost:3005/cdn/legacy/js-integrations',
         getSourceConfig: () => ({
            updatedAt: new Date().toISOString(),
            source: {
               // Use valid values from RS dashboard
               name: SOURCE_NAME,
               id: SOURCE_ID,
               workspaceId: WORKSPACE_ID,
               writeKey: WRITE_KEY,
               updatedAt: new Date().toISOString(),
               config: { 
                  statsCollection: {
                     errors: {
                        enabled: false
                     },
                     metrics: {
                        enabled: false
                     },
                  }
               },
               enabled: true,
               destinations: [
                  {
                     config: {
                           id: 'someId',
                           ... add other properties as needed
                     },
                     id: 'dummyDestinationId',
                     enabled: true,
                     deleted: false,
                     destinationDefinition: {
                           name: 'TestIntegrationOne',
                           displayName: 'Test Integration One',
                     }
                  }
               ]
            }
         })
      });
      ```
   - Set environment variables (WRITE_KEY, DATAPLANE_URL) in `.env` file.
   - Run `npm run start`

### 5. Automated testing
Implement automated tests for your integration:

```bash
# Run tests for specific integration at packages/analytics-js-integrations/
npm run test -- TestIntegrationOne/
```

### 6. Configurations for the integration (in `rudder-integrations-config` repository)

In order to allow user to configure your integration via the RudderStack UI (control plane), you'll need to contribute to [`rudder-integrations-config`](https://github.com/rudderlabs/rudder-integrations-config) repository.

Create a new folder for your integration under [`src/configurations/destinations`](https://github.com/rudderlabs/rudder-integrations-config/tree/main/src/configurations/destinations) and then add the necessary configuration files as following.

**Two approaches for adding UI configurations:**

A. **Automated generation:**
   Create a placeholder file by changing the values in the template available at [`src/test/configData/inputData.json`](https://github.com/rudderlabs/rudder-integrations-config/blob/main/test/configData/inputData.json) and then run following command
   ```bash
   python3 scripts/configGenerator.py <path-to-placeholder-file>
   ```
B. **Manual configuration:**
   Add config files in `src/configurations/destinations` using the [existing templates](https://github.com/rudderlabs/rudder-integrations-config/blob/main/test/configData/inputData.json) as reference.
* Define the necessary configuration fields, such as API keys or customer IDs
* `db-config.json`: Define the fields needed for the web source in this file. Field names are immutable and should be intuitive
    * Include the integration's name, display name, supported sources, connection modes, and configuration fields
    * Specify secret keys for secure storage
* `ui-config.json`: Specify how the fields should be presented in the RudderStack dashboard, such as text boxes or dropdowns
* `schema.json`: Define validation rules for the data, using JSON schema specification. Test data should be created for schema validation

**Best practices of configuration management:**

Decide which configurations should be set via the UI/dashboard and which can be passed in code to an event integration property object at the client side, following key points will help in making the decision:

  * Configurations in the UI/dashboard are meant for authentication and customizing integration behavior
  * Avoid over-complicating configurations in the UI, as this can be confusing.
  * Using the config via UI allows changes without needing to update app instrumentation
  * Config options in the UI are generic, whereas the integration object can also customize the behavior per event


### 7. Deployment and support
Once development is complete:
1. The RudderStack team will handle production deployment
2. An announcement will be made in the [Release Notes](https://www.rudderstack.com/docs/releases/) and Slack `#product-releases` channel
3. Ongoing support is available through:
   - GitHub PR feedback
   - [RudderStack Slack community](https://rudderstack.com/join-rudderstack-slack-community/) `#contributing-to-rudderstack` channel

### 8. Best practices
- Draft the integration plan document before coding
- Be judicious in choosing where you want to allow integration users to configure settings (in the control plane vs the sdk instrumentation code)
- Follow existing integration examples
- Document all configuration options
- Keep code modular and maintainable

Building a RudderStack integration requires attention to detail and thorough testing. The RudderStack team provides support throughout the development process, ensuring your integration meets quality standards and works reliably in production.

## References

- [RudderStack community on Slack](https://rudderstack.com/join-rudderstack-slack-community/)
- [Recording of the community workshop to develop device mode integration](https://youtu.be/70w2ESMBPCI)
- [Guide to develop source and cloud mode destination integration](https://github.com/rudderlabs/rudder-transformer/blob/develop/CONTRIBUTING.md)
- [Recording of the community workshop to develop source and cloud mode integration](https://youtu.be/OD2vCYG-P7k)
- [RudderStack Event Specification](https://www.rudderstack.com/docs/event-spec/standard-events/)

----

We look forward to your feedback on improving this project!

<!----variables---->

[CLA]: https://forms.gle/845JRGVZaC6kPZy68
