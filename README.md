<p align="center">
  <a href="https://www.rudderstack.com/?utm_source=github&utm_medium=readme&utm_content=rudder-sdk-js-header-banner">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://www.rudderstack.com/brand/readme/header-banner-dark.png">
      <img src="https://www.rudderstack.com/brand/readme/header-banner-light.png" alt="RudderStack: the agentic CDP that runs on your warehouse" width="100%">
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://www.rudderstack.com/join-rudderstack-slack-community/"><img src="https://www.rudderstack.com/brand/readme/slack-badge.svg" alt="Join the RudderStack Slack community"></a>
  <a href="https://hub.docker.com/r/rudderlabs/rudder-server"><img src="https://img.shields.io/docker/pulls/rudderlabs/rudder-server" alt="RudderStack server Docker pulls"></a>
  <a href="https://www.npmjs.com/package/@rudderstack/analytics-js"><img src="https://img.shields.io/npm/d18m/@rudderstack/analytics-js?label=JS&logo=javascript&logoColor=white" alt="JS SDK downloads"></a>
  <a href="https://www.npmjs.com/package/@rudderstack/rudder-sdk-node"><img src="https://img.shields.io/npm/d18m/@rudderstack/rudder-sdk-node?label=Node.js&logo=nodedotjs&logoColor=white" alt="Node.js SDK downloads"></a>
  <a href="https://pypi.org/project/rudder-sdk-python/"><img src="https://static.pepy.tech/personalized-badge/rudder-sdk-python?period=total&units=abbreviation&left_color=grey&right_color=brightgreen&left_text=Python" alt="Python SDK downloads"></a>
  <a href="https://www.npmjs.com/package/@rudderstack/rudder-sdk-react-native"><img src="https://img.shields.io/npm/d18m/@rudderstack/rudder-sdk-react-native?label=React%20Native&logo=react&logoColor=white" alt="React Native SDK downloads"></a>
</p>

# RudderStack JavaScript SDK

<p align="center">
  Track customer events from your website and deliver them to your configured destinations with RudderStack. This repository contains the browser SDK, its plugins and device-mode integrations.
</p>

<p align="center">
  <b>
    <a href="https://www.rudderstack.com/?utm_source=github&utm_medium=readme&utm_content=rudder-sdk-js-nav">Website</a> ·
    <a href="https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/?utm_source=github&utm_medium=readme&utm_content=rudder-sdk-js-nav">Docs</a> ·
    <a href="https://github.com/rudderlabs/rudder-iac">CLI</a> ·
    <a href="https://github.com/rudderlabs/rudder-agent-skills">Agent Skills</a> ·
    <a href="https://github.com/rudderlabs/rudderstack-mcp">MCP</a> ·
    <a href="https://www.rudderstack.com/join-rudderstack-slack-community/">Slack</a> ·
    <a href="https://x.com/RudderStack">X</a>
  </b>
</p>

<p align="center">
  <a href="https://www.rudderstack.com/readme-announcement-header/?utm_source=github&utm_medium=readme&utm_content=rudder-sdk-js-announcement-header">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://www.rudderstack.com/brand/readme/announcement-header-dark.png">
      <img src="https://www.rudderstack.com/brand/readme/announcement-header-light.png" alt="Latest from RudderStack" width="100%">
    </picture>
  </a>
</p>

## Contents

- [Key features](#key-features)
- [Get started](#get-started)
- [How it works](#how-it-works)
- [Migration and browser APIs](#migration-and-browser-apis)
- [Security hardening](#security-hardening)
- [Self-hosted control plane](#self-hosted-control-plane)
- [Platform examples and service workers](#platform-examples-and-service-workers)
- [Build and debug with AI agents](#build-and-debug-with-ai-agents)
- [Contributing](#community-and-contributing)

## Key features

- **Browser event collection:** Identify visitors and capture page views and custom events with the [JavaScript SDK APIs](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/supported-api/?utm_source=github&utm_medium=readme&utm_content=rudder-sdk-js-features).
- **Flexible delivery:** Send events to destinations through the [RudderStack data plane or device-mode SDKs](https://www.rudderstack.com/docs/destinations/rudderstack-connection-modes/?utm_source=github&utm_medium=readme&utm_content=rudder-sdk-js-features).
- **Browser installation choices:** Use the [CDN snippet or an npm package](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/installation/?utm_source=github&utm_medium=readme&utm_content=rudder-sdk-js-features) in your web application.
- **Hardening options:** Bundle plugins, turn off optional polyfills and limit vendor script loading; see [Security hardening](#security-hardening).

## Get started

Create a JavaScript source and get its write key and data plane URL in your [RudderStack workspace](https://app.rudderstack.com/signup?type=freetrial&utm_source=github&utm_medium=readme&utm_content=rudder-sdk-js-get-started).

### CDN (recommended for a quick start)

Follow the [CDN quickstart](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/quickstart/#using-cdn) to add the snippet to your page. Replace the write key and data plane URL in the snippet's **existing `rudderanalytics.load` call** with your own values, and set any load options there. Calling `load` again with the same write key will not change its configuration.

The v3 SDK **does not call `page` automatically**. After the configured snippet, call it explicitly if you want a page view:

```javascript
rudderanalytics.page();
```

For synchronous script loading, see the [installation guide](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/installation/#synchronous-loading).

### npm (for browser bundlers)

Install the [browser package](https://www.npmjs.com/package/@rudderstack/analytics-js):

```sh
npm install @rudderstack/analytics-js
```

Create and load an instance once, then reuse it throughout your browser application. The package exports `RudderAnalytics` by name in both ESM and CommonJS:

```javascript
// ESM: analytics.js
import { RudderAnalytics } from '@rudderstack/analytics-js';

const rudderAnalytics = new RudderAnalytics();
rudderAnalytics.load('YOUR_WRITE_KEY', 'https://your-dataplane-url');
rudderAnalytics.page();

export { rudderAnalytics };
```

```javascript
// CommonJS: analytics.cjs
const { RudderAnalytics } = require('@rudderstack/analytics-js');

const rudderAnalytics = new RudderAnalytics();
rudderAnalytics.load('YOUR_WRITE_KEY', 'https://your-dataplane-url');
rudderAnalytics.page();

module.exports = { rudderAnalytics };
```

This npm package is for **browser use**, not Node.js applications. For server-side tracking, see the [Node.js SDK](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-node-sdk/). Find framework-specific usage in the [Angular](examples/angular/), [React](examples/reactjs/) and other [examples](examples/).

To verify setup, send a test event with `rudderAnalytics.track('Test Event')` (or `rudderanalytics.track('Test Event')` with the CDN snippet) and check its delivery in your RudderStack workspace.

## How it works

The browser SDK collects events and sends them to the RudderStack data plane for cloud-mode destinations. For device-mode destinations, it loads the configured integration and vendor SDK in the browser. See the [connection modes documentation](https://www.rudderstack.com/docs/destinations/rudderstack-connection-modes/?utm_source=github&utm_medium=readme&utm_content=rudder-sdk-js-architecture) for the tradeoffs.

## Migration and browser APIs

If you are migrating the JavaScript SDK from an older version (<= v1.1), see the [Migration Guide](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/migration-guide/) for details. Remember to add explicit `page()` calls when migrating to v3.

The [`load` API](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/load-js-sdk/) takes a write key, a data plane URL and optional [load options](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/load-js-sdk/#loading-options), as shown above.

### Identify users

The [`identify` API](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/supported-api/#identify) associates a user ID and traits with subsequent actions. Anonymous visitors receive an `anonymousId` automatically; you do not need to call `identify` for them.

```javascript
rudderanalytics.identify('user-123', { email: 'alex@example.com', firstName: 'Alex' });
```

### Track actions

Use [`track`](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/supported-api/#track) to send an event and its properties:

```javascript
rudderanalytics.track('Order Completed', { revenue: 30, currency: 'USD' });
```

### Wait for initialization

[`ready`](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/supported-api/#ready-api) calls your callback when the SDK and its device-mode destinations have initialized:

```javascript
rudderanalytics.ready(() => {
  console.log('SDK and destinations are ready');
});
```

If you need to act when the SDK loads **before** device-mode destinations are ready, use [`onLoaded`](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/load-js-sdk/#onloaded). For CDN installation, **replace the snippet's existing `rudderanalytics.load` call** with this call; do not add a second one:

```javascript
rudderanalytics.load('YOUR_WRITE_KEY', 'https://your-dataplane-url', {
  onLoaded: () => console.log('Anonymous ID:', rudderanalytics.getAnonymousId()),
});
```

For npm installation, add `onLoaded` to your instance's **initial** `rudderAnalytics.load` call instead. A later call with the same write key will not update the options or run the callback.

See the [supported APIs](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/supported-api/) for more methods.

## Security hardening

For detailed guidance, see [Harden the JavaScript SDK](https://www.rudderstack.com/docs/sources/event-streams/sdks/rudderstack-javascript-sdk/sdk-hardening/). Reduce reliance on external resources that could disrupt event flow or compromise your app by installing with npm and choosing how destinations load.

[Device mode](https://www.rudderstack.com/docs/destinations/rudderstack-connection-modes/#device-mode) destinations load third-party vendor SDKs into your website, so avoid them and use [cloud mode](https://www.rudderstack.com/docs/destinations/rudderstack-connection-modes/#cloud-mode) destinations instead. Steps 1 and 2 apply to every NPM setup; for the CDN snippet, see [Hardening the CDN snippet](#hardening-the-cdn-snippet). In step 3, choose cloud mode destinations only (3a) for the most hardened setup, where the SDK loads no device mode destinations, or strict mode (3b) if you must keep device mode destinations.

1. **Use the bundled NPM export.** The SDK then makes no request to download plugins at runtime. You can also [self-host the plugins and integration SDKs](https://www.rudderstack.com/docs/user-guides/how-to-guides/self-hosting-js-sdk/) or serve the SDK from [your own domain](https://www.rudderstack.com/docs/user-guides/how-to-guides/custom-domains/).

   ```javascript
   import { RudderAnalytics } from '@rudderstack/analytics-js/bundled';
   ```

2. **Disable polyfills.** Set `polyfillIfRequired` to `false` so the SDK adds no polyfills script from a third-party domain.

3. **Choose how destinations load:**

   a. **Cloud mode destinations only: mock the source configuration.** With a `getSourceConfig` function, the SDK makes no source configuration request. The mocked configuration lists no destinations, so the SDK loads no vendor SDKs. Cloud mode destinations still receive your events, as RudderStack routes them on the server. See the full `load` call below.

   b. **Device mode destinations: use strict mode.** The SDK needs the real source configuration to load device mode destinations, so do not mock it. Set `vendorSdkVersionPolicy` to `strict` so the SDK loads only the vendor SDKs it can pin. Destinations whose vendor scripts cannot be pinned are skipped; destinations without vendor scripts, custom integrations and vendor scripts loaded from URLs you set still load.

   ```javascript
   rudderAnalytics.load('YOUR_WRITE_KEY', 'https://your-dataplane-url', {
     polyfillIfRequired: false,
     vendorSdkVersionPolicy: 'strict',
   });
   ```

Without strict mode, the SDK still loads an exact release of each vendor SDK it can pin (Amplitude, Bugsnag, Iterable, Keen, LaunchDarkly, Rollbar and Sentry), verified with a Subresource Integrity (SRI) hash. If the vendor's file changes, the browser refuses to run it, and only that destination is affected.

The final `load` call for a setup with cloud mode destinations only (steps 1, 2 and 3a):

```javascript
import { RudderAnalytics } from '@rudderstack/analytics-js/bundled';

const rudderAnalytics = new RudderAnalytics();
const writeKey = 'YOUR_WRITE_KEY';

rudderAnalytics.load(writeKey, 'https://your-dataplane-url', {
  polyfillIfRequired: false,
  getSourceConfig: () => ({
    updatedAt: new Date().toISOString(),
    source: {
      // Use the actual source values from your RudderStack dashboard.
      name: 'YOUR_SOURCE_NAME',
      id: 'YOUR_SOURCE_ID',
      workspaceId: 'YOUR_WORKSPACE_ID',
      writeKey,
      updatedAt: new Date().toISOString(),
      config: {
        statsCollection: {
          errors: { enabled: false },
          metrics: { enabled: false },
        },
      },
      enabled: true,
      destinations: [],
    },
  }),
});

export { rudderAnalytics };
```

### Hardening the CDN snippet

If you must load the SDK using the CDN snippet, pin `sdkVersion` to an exact release and leave `sdkFileName` unchanged:

```javascript
var sdkVersion = '3.x.y'; // Replace with the exact release you deploy.
```

The SDK derives the plugins and integration SDK paths from its own script URL, so this also pins them, unless you set `destSDKBaseURL` or `pluginsSDKBaseURL` in the `load` options. Update those to the pinned version too, or remove them.

> **IMPORTANT**: A pinned SDK does not receive fixes or security updates automatically. Watch the [releases](https://github.com/rudderlabs/rudder-sdk-js/releases) and update `sdkVersion` with each release.

## Self-hosted control plane

**Control Plane Lite is deprecated** and does not work with rudder-server versions after v1.2. For a new deployment, follow the [RudderStack Open Source control plane setup](https://www.rudderstack.com/docs/get-started/rudderstack-open-source/control-plane-setup/#rudderstack-open-source).

If you still use [Control Plane Lite](https://www.rudderstack.com/docs/get-started/rudderstack-open-source/control-plane-lite/), set the `configUrl` load option to your control plane URL:

```javascript
rudderanalytics.load('YOUR_WRITE_KEY', 'https://your-dataplane-url', {
  configUrl: 'https://your-control-plane-url',
});
```

## Platform examples and service workers

The service worker export is **no longer part of the JavaScript SDK npm package**. Use the separate [@rudderstack/analytics-js-service-worker package](https://www.npmjs.com/package/@rudderstack/analytics-js-service-worker) for worker environments.

- [Chrome extension example](examples/chrome-extension/USAGE.md): Use the browser SDK in a manifest v3 content script or the service worker package in a background worker.
- [Serverless examples](examples/serverless/USAGE.md): Use the service worker package in Cloudflare Workers or Vercel Edge functions.

## Build and debug with AI agents

These tools work with a RudderStack workspace; they are not required to install or run the browser SDK.

### CLI

[rudder-cli](https://github.com/rudderlabs/rudder-iac) manages RudderStack resources as code from your terminal, CI or coding agent. See the [CLI docs](https://www.rudderstack.com/docs/rudder-cli/).

```sh
curl -fsSL https://github.com/rudderlabs/rudder-iac/releases/latest/download/install.sh | sh
```

### Agent Skills

[RudderStack Agent Skills](https://github.com/rudderlabs/rudder-agent-skills) help Claude Code, Cursor and other agents instrument events, design tracking plans, write transformations and use the CLI and MCP.

```sh
npx skills add rudderlabs/rudder-agent-skills
```

### MCP

[RudderStack MCP](https://github.com/rudderlabs/rudderstack-mcp) connects AI agents to your RudderStack workspace for debugging event delivery and managing resources. It supports hosted OAuth sign-in; see the [MCP docs](https://www.rudderstack.com/docs/ai-features/rudderstack-mcp/).

[![Add to Claude](https://img.shields.io/badge/Claude-Add_connector-D97757?style=for-the-badge&logo=claude&logoColor=white)](https://claude.ai/directory/rudderstack) [![Add to Cursor](https://img.shields.io/badge/Cursor-Install-000000?style=for-the-badge&logo=cursor&logoColor=white)](https://cursor.com/install-mcp?name=RudderStack&config=eyJ1cmwiOiJodHRwczovL21jcC5ydWRkZXJzdGFjay5jb20vbWNwIn0%3D) [![Install in VS Code](https://img.shields.io/badge/VS_Code-Install-0098FF?style=for-the-badge)](https://insiders.vscode.dev/redirect/mcp/install?name=rudderstack&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fmcp.rudderstack.com%2Fmcp%22%7D) [![Add to ChatGPT and Codex](https://img.shields.io/badge/ChatGPT_·_Codex-Add_plugin-10A37F?style=for-the-badge)](https://chatgpt.com/plugins/plugin_asdk_app_6aebf323cd988191908f165b9d1aba1e)

Or add this URL to your MCP client:

```text
https://mcp.rudderstack.com/mcp
```

<p align="center">
  <a href="https://www.rudderstack.com/readme-announcement-footer/?utm_source=github&utm_medium=readme&utm_content=rudder-sdk-js-announcement-footer">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://www.rudderstack.com/brand/readme/announcement-footer-dark.png">
      <img src="https://www.rudderstack.com/brand/readme/announcement-footer-light.png" alt="Also from RudderStack" width="100%">
    </picture>
  </a>
</p>

## Community and contributing

Thanks to everyone who has [contributed to the JavaScript SDK](https://github.com/rudderlabs/rudder-sdk-js/graphs/contributors) and [RudderStack open source](https://github.com/rudderlabs). To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md), including the guide to adding device-mode integrations. For local development, use `npm run setup` and `npm run build`; the repository [scripts](package.json) and contributing guide have the current build commands.

- Questions and help: [Slack community](https://www.rudderstack.com/join-rudderstack-slack-community/)
- Bugs and feature requests: [GitHub issues](https://github.com/rudderlabs/rudder-sdk-js/issues)
- Security reports: [SECURITY.md](SECURITY.md) (please report privately, not in a public issue)

If this SDK is useful to you, a star helps more people find it.

## License

The JavaScript SDK is released under the [MIT License](LICENSE.md).
