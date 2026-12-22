# Conventions

> Coding conventions and naming schemes — things a linter can't catch.
> Append-only. Agent-authored sections may optionally carry an HTML-comment tag
> (e.g., `<!-- pr:<id> -->`) identifying the writer/PR/run; human-authored
> sections are conventionally left untouched by automated runs.

## Repository Conventions (RUD-2781)

<!-- linear:RUD-2781 -->

- Package-level boundaries are encoded via Nx tags (`type:*`, `scope:*`) and enforced centrally; new modules should preserve this tag taxonomy to keep dependency constraints meaningful (`nx.json:58`, `packages/analytics-js/project.json:7`).
- Modern SDK naming prefers explicit manager/service suffixes (`ConfigManager`, `PluginsManager`, `UserSessionManager`) and `default*` singleton exports for shared instances (`packages/analytics-js/src/components/configManager/ConfigManager.ts::ConfigManager`, `packages/analytics-js/src/services/PluginEngine/PluginEngine.ts::defaultPluginEngine`).
- Public API surfaces preserve Segment-style overloads at facade level, while core methods consume normalized payload objects (`packages/analytics-js/src/app/RudderAnalytics.ts::RudderAnalytics.track`, `packages/analytics-js/src/components/core/Analytics.ts::Analytics.track`).
- The repo intentionally keeps both modern TypeScript-heavy code (`analytics-js`) and legacy JavaScript (`analytics-v1.1`); avoid “normalizing” one line to the other unless a task explicitly spans both (`packages/analytics-js/src/index.ts:1`, `packages/analytics-v1.1/src/core/analytics.js:1`).
- Commit scopes are treated as repository API: scopes should be Nx project names or approved custom scopes (`release`, `monorepo`, `examples`, `deps`) (`commitlint.config.js:1`).
- File layout convention is package-local (`src`, `__tests__`, `__fixtures__`, `rollup.config.mjs`), and top-level scripts prefer `nx run-many` / `nx affected` wrappers instead of ad hoc per-package loops (`package.json:8`).

## RUD-2781 — Automation Guidance Location

<!-- linear:RUD-2781 -->

- Repository automation guidance is anchored in `CLAUDE.md`; no `AGENTS.md` file exists in this repo, so agent workflows should default to `CLAUDE.md` as the canonical instructions source.

## INT-7067 — OpenAI Ads Registration Constants

- OpenAI Ads device-mode registration uses package-local constants plus a literal `OPENAI_ADS` key in `packages/analytics-js-integrations/src/integrations/index.js`; also keep `OPENAI_ADS_NAME` and `OPENAI_ADS_DISPLAY_NAME` available from `packages/analytics-js-integrations/src/constants/Destinations.ts` because the package constants parity test imports every integration and compares those exports.

## DOCS-2581 — Named Integration Build Command

- Build one named device mode integration from `packages/analytics-js-integrations` with `npm run build:integration:cli --intg=<Name>`; the generic `build:integration` and `build:integration:modern` scripts do not consume an integration-name argument — prefix `BROWSERSLIST_ENV=modern` for the modern variant. Output lands in `dist/cdn/<legacy|modern>/js-integrations` as defined in `rollup.config.mjs`.

## SDK-6044 — Vendor SDK pinning

- Integrations own pin support through the instance method `getVendorSdkPinSupport()`: `'full'` for registered exact-version URL/SRI artifacts, `'no-script'` for no vendor script, and `'customer'` when the customer supplied the vendor script URL or a part of it. Missing methods and `'none'`/undefined fail closed; the plugin has no build-time support map.
- Return `'customer'` when the customer supplied the vendor script URL or a part of it, including a URL on the default vendor host: non-empty `sdkBaseUrl` after removing trailing slashes for GA4/GA4_V2 and Google Ads; a non-empty string `nativeSdkUrl` for Appcues; truthy `customDomain` for Rockerbox; or defined `MIXPANEL_CUSTOM_LIB_URL` for Mixpanel. Unset settings return `'none'`; strict mode loads `'customer'` integrations without gating.
- Strict enforcement runs after consent and integration bundle download, immediately before `init()`. Unsupported destinations log one error and enter failed-destination state immediately, without vendor script insertion, ready timeout, or telemetry. Custom integrations and `'customer'` support are allowed. Only the top-level load option `vendorSdkVersionPolicy: 'strict'` is public; integrations and consent policies are ignored and cannot override it. Keep `integrations.All` boolean so global event configuration preserves cloud-mode delivery. Floating is internal and unreachable from config.
- Pinned URL/integrity exports require a method returning `'full'`; the constants guardrail checks exact-version HTTPS URLs, same vendor hostname, and SHA-384 integrity. The hash verifier rejects literal `'full'` methods without registered artifacts. See `CONTRIBUTING.md` for the loading contract.

## SDK-7262 — Manual Npm Package Deprecations

- npm package deprecations are maintainer-operated for exact package versions with interactive npm login and 2FA, not CI-driven. The former `scripts/deprecate-beta-packages.sh` was removed because it wrote a token into npm configuration.

## MAR-3379 — Browser SDK README Import Examples

- Use the named `RudderAnalytics` export in both ESM and CommonJS examples for `@rudderstack/analytics-js`: `packages/analytics-js/src/index.ts` exports it by name, and the package root exports support both `import` and `require`. Avoid presenting the CommonJS constructor as a default export.
