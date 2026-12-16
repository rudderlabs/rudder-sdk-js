# Feedback

> Durable human direction, review guidance, and corrections.
> Append-only. Agent-authored sections may optionally carry an HTML-comment tag
> identifying the writer/PR/run; human-authored sections are conventionally left
> untouched by automated runs.

## RUD-3124 — Canonical MoEngage India Region

- Use only the canonical control-plane value `IND` for MoEngage India's `dc_3` web data-center mapping; do not retain the legacy `IN` spelling as an alias or include it in parameterized browser coverage. This requester direction supersedes an earlier review suggestion to preserve `IN` compatibility (`packages/analytics-js-integrations/src/integrations/MoEngage/utils.js`, `packages/analytics-js-integrations/__tests__/integrations/MoEngage/browser.test.ts`).

## INT-7215 — Facebook Pixel Multi-Destination Regression Coverage

- Facebook Pixel `page()` regression coverage should instantiate two destinations with distinct pixel IDs and prove that each emits exactly one `trackSingle` call scoped to its own pixel. Also cover `getEventId` falling back to `message.messageId` when no `event_id` exists in traits, context traits, or properties, preserving Meta device/cloud deduplication behavior (`packages/analytics-js-integrations/__tests__/integrations/FacebookPixel/browser.test.js`).

## INT-7435 — Resolve OpenAI Ads Hashing Config at Integration Boundary

- Resolve the default-on `isHashRequired` setting once in the OpenAI Ads browser integration (for example, `this.isHashRequired = this.config.isHashRequired ?? true`) and pass the resulting boolean explicitly to `buildUserData`; keep `buildUserData` and `hashUserValue` parameters required rather than adding duplicate helper-level defaults that can drift (`packages/analytics-js-integrations/src/integrations/OpenAIAds/browser.js`, `packages/analytics-js-integrations/src/integrations/OpenAIAds/utils.js`).

## INT-7311 — Sentry Uses One SDK Version

- Use one Sentry version for all Rudder build targets. The current selection is 7.120.4 ES5 so the same vendor artifacts can run in the legacy build.

## SDK-7262 — Keep Credential Removal Focused

- Keep npm credential-removal PRs focused on release and rollback paths. Make Dependabot configuration and unrelated CI runner migrations separate changes. Put detailed operator procedures in the shared JS SDK release runbook; do not link to that internal runbook from this public repository's contributor documentation.
- Preserve the intentional `.github/dependabot.yml` policy established in PR #3325 (SDK-5569) during npm-token removal. A generic CI repository-check finding is not authorization to change that policy; take proposed Dependabot changes to the SDK team separately.

## SDK-7363 — Preserve Upstream Integration Fixes Alongside SRI

- When integrating customer-script SRI changes with upstream, retain the SDK-7538 Matomo `isReady()` fix (wait for `isLoaded()`, then push settings and return true) and the #3439 `getValue` replacement in PostHog and Post Affiliate Pro. Do not reintroduce the external `get-value` dependency (`packages/analytics-js-integrations/src/integrations/Matomo/browser.js`, `packages/analytics-js-integrations/src/integrations/Posthog/browser.js`, `packages/analytics-js-integrations/src/integrations/PostAffiliatePro/browser.js`).

## SDK-7263 — Release Egress Review Guidance

- Keep release egress allowlists and their maintenance instructions in the `js-sdk-release` skill in `rudderlabs/ai-code-skills`, the canonical internal release runbook, rather than public `rudder-sdk-js` documentation. Do not mark the egress PR ready until release and beta traffic has informed the lists.
- For optional release-thread artifact downloads, permit only the exact artifact-storage hostname observed in StepSecurity insights; do not add `*.blob.core.windows.net:443` as a blanket exception.
- Last-release traffic showed Nx Cloud access from `.github/workflows/publish-new-release.yml`'s `release` job and `.github/workflows/deploy-npm.yml`'s `deploy` job. Add `cloud.nx.app:443` to those two block-mode allowlists only; leave unrelated jobs and existing endpoint entries unchanged.
