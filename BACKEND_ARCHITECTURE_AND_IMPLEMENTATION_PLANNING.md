# Backend architecture and implementation plan: LangChain routing and interactive Jira

**Status:** LangChain routing and live visibility are implemented; their earlier baseline descriptions below are historical. The interactive Jira requirement is documented in section 13 and is not implemented yet. Section 13 supersedes earlier statements that Jira import is out of scope. Complete each new backend phase with automated tests, Postman verification and explicit approval before the next phase; frontend follows all new backend phases.

## 1. Original application baseline (historical)

This section records the pre-LangChain inspection, not the current implemented state. Later verification sections describe completed work; section 13 defines the new Jira scope.

The project is an npm-workspace TypeScript application: React/Vite in `frontend/` and Express in `backend/`. The backend loads the root `.env`; the browser calls the backend, never Jira or a model provider directly.

1. **Jira is a separate workflow.** `POST /api/jira/connect` calls `backend/src/jiraClient.ts`, which reads the Jira token from the OS credential store and retrieves up to 50 project issues from Jira's search API. The UI displays their key, summary, status and type. It does **not** copy a selected Jira issue into the generation form or retrieve its acceptance criteria.
2. **Generation starts from manual form fields.** The UI sends title, summary, acceptance criteria, and optional description/additional information to `POST /api/generate-tests`.
3. `backend/src/routes/generate.ts` validates the request with `backend/src/schemas.ts`, builds text with `backend/src/prompt.ts`, creates `backend/src/llm/groqClient.ts`, and calls Groq directly.
4. The route parses JSON, checks `GenerateResponseSchema`, and returns test cases plus `model`, `promptTokens`, and `completionTokens`. The current model-output schema requires both token fields before the route replaces them with provider usage.
5. The Groq client currently logs partial API-key material, complete prompts and responses, and provider error details. Remove this exposure as part of replacing that client; do not reproduce it in the new design. Treat previously exposed key material according to the organization's rotation policy.

There is **no database**, generation history, automated test script, model router, provider fallback, or frontend model-selection control in the inspected project. Jira behavior is not being expanded by this plan.

## 2. Target architecture in plain language

LangChain provides a consistent way to call chat models through provider integrations. It does not decide the business policy for switching: our backend owns that decision, validates the answer, and enforces limits. We do not need an agent, LangGraph, a vector database, or a new database for this synchronous task.

```mermaid
flowchart LR
  UI[Existing React form] --> API[POST /api/generate-tests]
  API --> Validate[Validate request]
  Validate --> Prompt[Existing prompt builder]
  Prompt --> Classify[Estimate size and classify complexity]
  Classify --> Router[Policy: eligible ordered models]
  Router --> Attempt[Bounded attempt coordinator]
  Attempt --> LC[LangChain chat adapter]
  LC --> Groq[Groq]
  LC --> OpenAI[OpenAI]
  LC --> Anthropic[Anthropic]
  Groq --> Check[Validate generated cases]
  OpenAI --> Check
  Anthropic --> Check
  Check -->|valid| Response[Existing response + optional metadata]
  Check -->|eligible failure| Attempt
  Attempt -->|exhausted| Error[Safe error + request ID]
  Attempt -. sanitized events .-> Observability[Logs and metrics]
```

Jira remains a parallel flow: UI -> Jira route -> Jira client -> credential store and Jira. Do not send Jira content to an additional provider unless that provider is approved for the data and the operator explicitly enables it.

## 3. Decisions and terminology

- **Provider** is the service, e.g. Groq, OpenAI, or Anthropic; **model** is a configured model ID at that provider.
- **Complexity** is a simple, testable estimate of the requested generation task, not a claim about the intrinsic difficulty of a story. Use deterministic rules first; do not spend a model call classifying it.
- **Routing** chooses the first eligible model and ordered alternatives. **Fallback** tries the next eligible model after a specifically classified failure. Retrying means another attempt against the *same* model; it is not fallback.
- **Configuration is server-side.** Start in automatic mode: operators configure the approved models, route order, context limits, and cost caps. The UI shows the outcome; it does not choose arbitrary model IDs or receive credentials. Manual overrides are out of scope.
- **Default deployment:** Groq enabled if its current key and model are configured; OpenAI and Anthropic disabled until separately configured and explicitly approved. This prevents a deployment from silently sending business data to a new third party. When all three are enabled, integration tests must prove cross-provider switching.
- **Safe rollback:** a backend feature flag chooses legacy Groq or LangChain before a request begins. Never retry a failed LangChain request through the legacy client automatically; that would bypass policy and duplicate calls. Remove sensitive legacy logging before the flag can be used. Retire the legacy path only after rollout acceptance.

## 4. Proposed backend structure

Keep the current Express layout; these are proposed responsibilities, not files that exist today.

| Location | Responsibility |
| --- | --- |
| `backend/src/routes/generate.ts` | HTTP parsing, request ID, invoke generation service, map typed outcomes to HTTP. No provider-specific logic. |
| `backend/src/schemas.ts` | Existing request and public response contracts; separate generated-cases validation from provider usage validation. |
| `backend/src/prompt.ts` | Existing prompt construction, adjusted so the model outputs cases, not fabricated usage. |
| `backend/src/services/generationService.ts` | Orchestrate prompt, classification, candidate selection, attempts, and validated response. |
| `backend/src/llm/modelRegistry.ts` | Validated operator-supplied models, capabilities, credentials-available status and policy. Never expose keys. |
| `backend/src/llm/modelRouter.ts` | Pure complexity, context-fit and policy decisions; returns ordered eligible candidates and safe reasons. |
| `backend/src/llm/attemptCoordinator.ts` | Deadline, retry, fallback, cancellation and attempt accounting. |
| `backend/src/llm/langchainClient.ts` | Create the appropriate LangChain chat model; normalize content, actual provider model, usage and typed failures. |
| `backend/src/llm/errors.ts` | Normalize provider errors without leaking raw bodies or secrets. |
| `backend/src/llm/groqClient.ts` | Existing legacy implementation during migration; sanitize logging and retain only behind the rollback flag. |
| `backend/src/observability/` | Request correlation, structured logs and metrics; keep implementation small and compatible with the deployment's collector. |
| `backend/src/**/__tests__/` or existing test convention | Focused automated tests for the services and route. Choose one test runner in phase B1; no runner is currently configured. |

`backend/src/jiraClient.ts`, `backend/src/routes/jira.ts` and the credential-store workflow stay unchanged. `frontend/` will be changed only after backend completion.

## 5. Dependencies and runtime — future implementation, not installed now

Install in the **backend workspace**, not the frontend. The root lockfile is shared and must be updated by npm during phase B1.

| Package | Purpose | Registry `latest` observed for planning |
| --- | --- | --- |
| `@langchain/core` | Shared LangChain model/message interfaces | 1.5.6 |
| `@langchain/groq` | Existing Groq through LangChain | 1.3.4 |
| `@langchain/openai` | OpenAI integration | 1.9.0 |
| `@langchain/anthropic` | Anthropic integration | 1.6.10 |

These are a registry snapshot, not a promise that the versions will still be latest or mutually compatible at implementation time. Recheck `latest`, release notes, peer dependencies, supported model features, security advisories and the lockfile together; pin a tested compatible set, not independently assumed versions. An extra `langchain` package is unnecessary if only the core and provider integrations are used.

The existing README permits Node 20; the observed OpenAI integration requires **Node 22 or later**. Standardize on an actively supported Node 22+ version that also satisfies Vite's engine requirement; verify the exact package engines at installation. The existing backend compiles to CommonJS with `moduleResolution: node`: verify both the TypeScript build and actual compiled Node startup with the chosen packages before deciding whether any module configuration migration is necessary. Preserve existing workspace commands.

References: [LangChain JavaScript chat integrations](https://docs.langchain.com/oss/javascript/integrations/chat), [LangChain install](https://docs.langchain.com/oss/javascript/langchain/install), [npm core](https://www.npmjs.com/package/@langchain/core), [npm Groq](https://www.npmjs.com/package/@langchain/groq), [npm OpenAI](https://www.npmjs.com/package/@langchain/openai), [npm Anthropic](https://www.npmjs.com/package/@langchain/anthropic). Provider models, pricing, context limits and availability change: verify them with provider documentation and account access at deployment.

## 6. Configuration and data structure

### 6.1 No database in the initial implementation

Store non-secret model policy in a backend configuration file or environment variables, validated at startup. Provider keys remain backend-only, injected through environment or the deployment's secret manager; never put them in the browser or commit them. Existing `groq_API_KEY`, `groq_MODEL`, and `groq_API_BASE` must remain supported during migration; map their names explicitly rather than silently breaking existing setup. Define `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` as optional until their providers are enabled. Verify any Groq custom base URL is actually supported by the selected adapter; fail configuration validation rather than silently ignoring it. Update `.env.example` with placeholders only during implementation.

Represent each approved model with: stable internal ID, provider, provider model ID, enabled/approved flag, approved data classification, supported task tier(s), context-window tokens, maximum output tokens, estimated cost ceiling/rank, and priority. Configure model limits from verified provider documentation; do not invent fixed context sizes. Validate uniqueness, positive limits, output reserve less than context window, supported provider, usable credentials for enabled entries, and at least one usable route. An intentionally disabled provider requires no key. Fail startup with an actionable secret-free configuration error for an enabled but invalid provider.

Policy defaults for the first implementation, adjustable by the operator after measurement:

| Decision | Initial rule |
| --- | --- |
| Complexity | `simple` if estimated input <= 2,000 tokens and acceptance criteria have <= 5 non-empty lines; otherwise `complex`. Treat unknown estimation as not safely fitting. |
| First choice | First approved and context-fitting model in the configured ordered list for the computed tier. Configure a higher-capability model first for complex tasks; there is no hardcoded provider preference. |
| Alternatives | Remaining eligible entries in order, preferably from different providers; enforce capability, data policy, cost ceiling and context fit for every attempt. Do not assume a cheaper or smaller model has equivalent quality. |
| Context budget | Estimated full system + user messages + provider overhead + reserved output + 20% safety margin must fit the configured context window. A 20% margin is provisional, not a proof of fit. Use a provider-appropriate tokenizer if available; otherwise a conservative estimator calibrated against actual provider usage. Never silently truncate story or acceptance criteria. |
| Limits | Maximum 3 total model calls per request, including retries, across all providers; 45-second overall server deadline and 15-second attempt timeout, including validation and waits. Initial values require load and provider testing. |

Make the accepted story length and JSON body size explicit in configuration and validation; align frontend limits. If no approved model can fit, reject with an actionable context-limit error. Do not silently summarize or split stories; those approaches alter coverage and require a separately designed and tested feature. If the provider still rejects context despite the estimate, classify that error and attempt a larger eligible context window within the remaining budget.

### 6.2 Optional persistence later

No schema or migration is needed now. If durable audit, multi-instance state or history becomes a requirement, separately approve a database, access model, retention and deletion policy. A minimal future design could contain `generation_request` (request ID, timestamps, policy version, status and non-content metadata) and `generation_attempt` (request ID, sequence, provider/model, duration, outcome and token counts), with a foreign key. Do not store prompts, test cases, credentials or Jira content by default. In-memory breaker/rate state, if later added, is per process and is not reliable as a fleet-wide limit; use a shared store only with an explicit design.

## 7. API contract and processing

### 7.1 Existing endpoints

| Method and path | Plan |
| --- | --- |
| `GET /api/health` | Preserve current simple liveness response. Do not claim provider readiness from it. |
| `POST /api/jira/connect` | Preserve request and response; no new generation coupling. |
| `POST /api/generate-tests` | Preserve the existing request fields and required response fields; add optional metadata below. |

No additional API is required for automatic server-side routing. An administrative model-configuration API, provider status API and browser-side selection are out of scope.

### 7.2 Generation request

Continue accepting `storyTitle`, `summary`, `acceptanceCriteria`, optional `description`, and optional `additionalInfo` as strings. Trim required values for validation, reject whitespace-only input, enforce configured length limits and reject invalid types. Preserve the request schema for old clients; never accept raw provider credentials, URLs, model IDs or fallback lists from the browser. The backend is authoritative even when the browser validates.

### 7.3 Successful response

Retain `cases`, optional `model`, and required numeric `promptTokens` and `completionTokens` so the existing UI keeps working. Add an **optional** `routing` object:

| Field | Type and meaning |
| --- | --- |
| `requestId` | Opaque correlation ID. |
| `provider` | Actual successful provider: `groq`, `openai`, or `anthropic`. |
| `model` | Actual successful provider model, if reported, otherwise the configured model ID; same value used in top-level `model`. |
| `complexity` | `simple` or `complex`. |
| `fallbackUsed` | Boolean: true only if a different candidate was attempted after the first candidate failed. A same-model retry alone is false. |
| `fallbackReason` | Optional safe enum: `rate_limit`, `unavailable`, `timeout`, `context_limit`, `invalid_output`, or `provider_configuration`; report the first failure that caused a switch, not raw errors. Omit if no switch. |
| `attemptCount` | Number of actual provider calls, including retries; no list of internal candidates is exposed. |
| `usageAvailable` | True only if both input and output usage were reported for the successful call. |

For backward compatibility, if either usage value is unavailable, keep the required numeric top-level fields at `0` for missing values and set `usageAvailable` false; frontend must display unavailable rather than treating zero as an actual measurement. Counts represent the successful call only; failed-attempt usage and cost may be unknown and must not be presented as complete. Validate generated `cases` separately; the model must not be trusted to produce usage or metadata. Preserve the existing `TestCase` field shapes. Validate JSON and schema before reporting success.

### 7.4 Error contract

Retain the existing top-level `error` string for old clients; add `code`, `requestId`, and optional bounded `retryAfterSeconds`. The server, not the browser, translates provider failures. Suggested stable mappings:

| HTTP | Code | Meaning / user action |
| --- | --- | --- |
| 400 | `INVALID_REQUEST` | Required field, type or configured size is invalid; correct the form. |
| 403 | `ROUTING_NOT_ALLOWED` | Data policy does not permit any otherwise suitable provider; contact the operator. |
| 413 | `CONTEXT_LIMIT` | No approved candidate can safely fit the request; shorten the story. |
| 422 | `CONTENT_REFUSED` | Provider refused the request under its content policy; do not switch to evade that refusal. |
| 429 | `RATE_LIMITED` | All eligible candidates were rate-limited; try later, using `retryAfterSeconds` only when trustworthy and bounded. |
| 502 | `INVALID_MODEL_OUTPUT` | All viable attempts returned unusable output; no partial cases are presented. |
| 503 | `PROVIDERS_UNAVAILABLE` | No eligible provider can currently complete the request or mixed transient attempts exhausted; retry later. |
| 504 | `GENERATION_TIMEOUT` | The overall deadline expired. |
| 500 | `INTERNAL_ERROR` | Unexpected bug or configuration issue; use request ID for support. |

If failure causes differ, precedence is: refusal -> 422 immediately; overall deadline -> 504; if all actual calls are rate-limited -> 429; if all actual calls are invalid-output -> 502; otherwise exhausted transient or runtime provider-configuration failures -> 503. If no suitable candidate is permitted by data policy -> 403; if approved models exist but none can fit, including after a provider context rejection -> 413. Operator-caused invalid static deployment configuration fails startup rather than masquerading as an upstream outage. A provider's 401/403 is logged as a configuration/security incident, not returned verbatim. Existing clients already handle non-2xx as errors.

### 7.5 Processing sequence

1. Assign an opaque request ID; validate and limit the HTTP body. Return 400 or 413 as appropriate without making a provider call.
2. Build the system/user prompt once, estimate the **entire** request and classify complexity. Treat story text as untrusted data; do not let it alter system instructions, routing, or tools.
3. Filter the registry by approval/data classification, enabled status, credential availability, capability, configured cost ceiling, context fit and current attempt budget; sort by tier policy.
4. Call the first candidate through the LangChain adapter, subject to the deadline and attempt timeout. Normalize provider success/error without logging content. Disable or account for automatic SDK/LangChain retries so the coordinator's three-call maximum is real.
5. Parse and validate the generated cases. Invalid JSON, empty content or schema failure is a failed attempt, never a successful empty result.
6. On an allowed failure, apply section 8; re-check context, policy, budget and remaining time before each call. Once a valid result is obtained, return it with actual routing metadata.
7. Cancel outstanding work on request disconnect or deadline where the provider adapter supports it; never start another attempt after cancellation. Log a sanitized terminal outcome. If all options fail, return the stable safe error.

## 8. Correct retry and fallback policy

One coordinator owns all attempts. Provider SDK retries must be disabled or included in the global call budget and deadline; verify this with mocks. Use exponential backoff with jitter only within the deadline, honor a trustworthy `Retry-After` only if it fits the budget, and never sleep beyond the deadline. The coordinator must distinguish request cancellation from provider timeout.

| Situation | Decision |
| --- | --- |
| 429 rate limit | Prefer switching to the next eligible provider immediately. If none exists, allow at most one same-model retry if `Retry-After` and the remaining deadline allow it. Never retry indefinitely. |
| Timeout, network failure, provider 5xx or confirmed model unavailable | Switch to the next eligible candidate; at most one same-model retry when no alternative is available and budget permits. Distinguish an unavailable model from a bad configured model name during startup/deployment checks. |
| Context window exceeded | Try a configured larger, eligible context window; no retry on the same too-small model and no truncation. If none fits, return `CONTEXT_LIMIT`/413. |
| Invalid JSON, empty content, schema-invalid output | Try a different eligible candidate at most once within the global limit. Validate again. Do not mark success, fabricate cases, or repeatedly repair output. |
| Provider 401/403, missing key, invalid model configuration | Do not retry the same configuration. Alert/log sanitized configuration failure. An independently approved and configured alternative may be attempted, but surface the incident; never bypass data policy. If no alternative succeeds, return a safe error. |
| Content-policy refusal, invalid user input, unsupported request or policy denial | Stop; return an appropriate sanitized client/actionable error. Never evade a provider safety refusal by switching models. |
| All models failed or no candidate approved | Return a non-success response with correlation ID; no success-shaped fallback, canned cases, or secret/provider response body. Distinguish configuration failure and data-policy denial from a transient outage. |

Record fallback cause only when a switch actually occurs; use `provider_configuration` for a runtime credential/configuration failure. Before implementing, define and test exact adapter mappings for each supported provider's SDK error types/status codes; do not classify errors by fragile free-text matching alone. Map a genuine context error even when it arrives with a generic 400. Content-policy refusal and invalid input must never be treated as ordinary transient failures.

## 9. Validations, logging and observability

- Validate configuration at startup; request size, required fields and model output at request time. Ensure configured model supports the chosen structured-output technique; use JSON parsing plus the existing Zod case schema as the cross-provider baseline. Enforce unique nonempty IDs and actionable nonempty fields if the resulting validation is compatible with current accepted behavior; test any tightening explicitly.
- Structured logs: `requestId`, event, policy version, complexity, provider, configured/actual model, attempt number, safe error class, duration, context-fit decision and success/failure. Never log keys (including prefixes/suffixes), authorization headers, raw provider bodies, full request/response, Jira token, or story content. Sanitize upstream errors before logging and returning them.
- Track request and attempt counts by provider/model/outcome, fallback counts by reason, end-to-end/attempt latency, timeout and 429 rates, context rejections, invalid outputs and reported tokens. Avoid request IDs, story data or unbounded model IDs as metric labels. Estimate cost only from versioned approved pricing and clearly label it estimated; missing usage means unknown cost.
- Establish baseline then set alerts for sustained generation failure, 429/fallback spikes, latency and unusual usage/cost; define owner and runbook. Do not call external telemetry platforms by default: enable only after data-governance approval with content capture disabled, retention/access controls defined, and sampling reviewed. Local structured logs are sufficient for initial development. Health liveness is not a paid provider probe.
- Protect endpoints appropriately before exposing the service beyond a trusted local environment: authentication/authorization, inbound rate limits, CORS allowlist, TLS, request limits, secret rotation and egress/data-residency controls. Current app has no user authentication; do not claim enterprise readiness merely from adding routing.

## 10. Backend implementation phases — finish all before frontend

Each phase ends with its gate. Keep a working build after each change and update `README.md`, `workflow.md` and `.env.example` during implementation, not in this planning-only task.

### B1 — Baseline, dependency and runtime readiness

1. Record current generation/Jira behavior with existing API contracts. Add a minimal test runner and route/service test seam; mock external providers and the Jira credential store where needed.
2. Select a supported Node 22+ release; update documented engine requirement and any runtime/CI configuration.
3. Recheck and install the latest mutually compatible four LangChain packages in the backend workspace; update `package-lock.json`. Verify `zod` peer compatibility, backend TypeScript/CommonJS compilation and **actual compiled startup**. Do not migrate module systems unless required and tested.
4. Sanitize legacy Groq logs immediately; never expose keys or story contents.

**Gate:** Existing form request/response and Jira route regression tests pass, root typecheck and backend build/start succeed, and no secret or story is emitted in a log-capture test.

### B2 — Registry, schemas and routing

1. Define and validate operator configuration and the approval gates in section 6. Preserve current Groq settings and explicitly map the feature flag.
2. Separate model-generated case schema from server-generated usage. Add optional public routing metadata and stable errors without removing current fields.
3. Implement deterministic complexity classification, context budgeting and candidate filtering/ordering as pure testable functions. Define a real, conservative estimation method and documented maximum input; verify supported context/output limits for each configured model.
4. Provide a disabled-by-default configuration template for OpenAI and Anthropic; no key values in source or browser.

**Gate:** Unit tests cover threshold boundaries, whitespace-only criteria, policy denial, unavailable key/configuration, context fit and overflow, duplicate entries and stable ordering. Old request and response contracts remain valid.

### B3 — LangChain adapters and Groq parity

1. Build the common chat adapter and Groq, OpenAI, Anthropic factories using their official integrations. Test provider-specific system/user messages, parameters, JSON extraction and reported model/usage normalization.
2. Connect Groq through the adapter first behind the feature flag; preserve configured base URL behavior or explicitly reject unsupported configuration. Replace model-generated usage with actual provider usage, preserving required numeric fields.
3. Provide a typed error classifier for each SDK, including 429, network/timeout, context, unavailable, auth and refusal cases. Do not rely on provider error strings alone.

**Gate:** Mocked adapter tests pass for each provider, a Groq parity test returns the same case structure, missing usage is visibly marked unknown, and legacy rollback stays available without exposing logs.

### B4 — Bounded fallback and API integration

1. Implement generation service and attempt coordinator with the exact budgets, exclusions and error contract in sections 7–8; ensure nested SDK retries cannot bypass them.
2. Wire the existing generate route to the new service; add request IDs and cancellation. Keep Jira and the old API response fields intact.
3. Add structured events and local metrics; establish operational alert/retention ownership. Do not enable external content tracing by default.

**Gate:** The deterministic scenario matrix below passes at the route and service levels; every failed attempt is counted; no extra provider calls occur after deadline, cancellation, success, a refusal, or exhausted budget.

### B5 — Verification, rollout and backend completion

1. Run automated tests, `npm run typecheck`, backend build and compiled startup. Run a small, approved, paid smoke test with synthetic stories for each enabled provider, using separately provisioned keys. Avoid forcing real provider outages or 429s; use mocks for those conditions.
2. Compare Groq-only feature-flag on/off behavior and verify rollback. Review data-transfer approval, secrets, log redaction, actual model availability, limits and pricing.
3. Verify with a backend-only HTTP client that old requests still work and the additive metadata is correct. Document configuration, enablement, errors, operator actions, deployment and rollback.

**Completion gate:** All automated checks pass; all three integrations and cross-provider fallback pass mocked tests; enabled provider smoke tests pass or are explicitly documented as blocked pending credentials/approval; no real user data used in testing. Only then begin frontend phases. A blocked provider smoke test is not a production-release approval.

**B5 verification snapshot:** 42 backend tests and 3 compiled-startup tests passed; workspace typecheck, backend build, and the smoke script typecheck passed. Mocked HTTP tests cover Groq-to-OpenAI and OpenAI-to-Anthropic switching; provider outage and rate-limit tests do not call live services. Legacy and routed Groq behavior and rollback configuration are covered by automated tests.

The current smoke-check environment reported `LLM_ROUTING_ENABLED` as disabled, so live provider smoke tests remain blocked and model availability, pricing, and data-transfer approvals have not been verified by this run. The earlier user-confirmed Groq Postman test is separate evidence, not a live smoke result for every provider. The user confirmed both B5 Postman checks passed and approved the frontend phase; live smoke calls are authorized only after the user configures and approves the enabled providers. These results are not production-release approval.

**Deployment scope update:** Groq and OpenAI are the user-selected active providers. Anthropic live verification is not required when its model entries are disabled; its adapter and mocked tests remain available. The reported Anthropic `provider_configuration` smoke failure is not a passing result. Confirm Groq and OpenAI live smoke success after disabling Anthropic; those status lines have not yet been supplied.

## 11. Mandatory switching test matrix

Tests use fake provider adapters, fixed jitter and short controlled timeouts. Some exercise real adapters against mocked local HTTP services; no external provider network or real secrets are required. Assert exact candidate order, reason, call count, status and returned metadata.

| Scenario | Expected result |
| --- | --- |
| Simple input at 2,000 tokens and 5 criteria lines | First eligible simple-tier model chosen. |
| 2,001 estimated tokens or 6 criteria lines | First eligible complex-tier model chosen; configured capability policy respected. |
| Primary 429 then another provider succeeds | One call each; correct actual provider/model, `fallbackUsed=true`, reason `rate_limit`. |
| Primary 429 with no alternative | At most one bounded same-model retry when permitted; on exhaustion 429; `Retry-After` never extends the deadline. |
| Primary 503 or connection failure, alternate succeeds | Valid cases returned with reason `unavailable`; exact calls within budget. |
| Per-attempt timeout, alternate succeeds | Reason `timeout`; no overlapping leaked request when cancellation is supported. |
| Preflight context overflow on first model | Skip it before calling; use eligible larger model. This is initial selection, so `fallbackUsed=false`. |
| Provider context rejection after a call | Switch to a larger eligible model; reason `context_limit`. If none fits, return 413. |
| Malformed JSON or schema mismatch, alternate succeeds | Failed output not returned; alternate output validated; reason `invalid_output`. |
| Provider refusal or bad request | No alternate call to evade policy; return safe 4xx. |
| Primary auth error, approved alternate succeeds | No retry on broken credentials; incident logged without secrets; fallback succeeds. |
| Approved candidates all fail, no candidates, or third-party transfer not approved | Non-success, no invented cases and no unapproved provider calls; verify specific configuration/policy error. |
| Mixed failures, deadline, caller disconnect | Correct precedence/status; maximum three total calls, bounded timing and no post-cancellation call. |
| SDK hidden retries | Configured or instrumented so wire calls never exceed global limit. |
| Missing token usage | Required numeric fields remain compatible and `usageAvailable=false`; no false usage/cost claim. |
| Regression/security | Existing Jira and Groq-only paths, reset-compatible contract, malformed inputs and output, config errors, and logs with no secrets or story text. |

Also test that a first candidate skipped in preflight is **not** labeled a fallback and a same-model retry alone is **not** labeled a switch.

## 12. Handoff

### Live routing visibility extension

Implement this extension backend-first, then frontend after explicit approval and the backend Postman check. Preserve existing JSON clients and the legacy rollback path.

1. Backend: add opt-in server-sent events on the existing generation POST using `Accept: text/event-stream`. Emit actual selected/switching/retrying provider/model and complexity immediately before attempts; keep policy, context, call-budget, refusal and cancellation rules unchanged. End with a result or safe error event. Non-streamed clients retain the existing JSON contract. Test arrival before completion, eligible switch order, preflight skip, retry identity, terminal errors and disconnects.
2. Frontend (pending approval): consume streamed progress using a single cancellable POST; show server-confirmed selection and condition-based switching in an accessible live status. Do not guess models, reconnect or retry billable requests automatically. Preserve legacy JSON, final results, reset and stale-response safety.
3. Integration: verify real browser progress against controlled providers, error/EOF behavior and no additional calls. Live providers remain a separately approved smoke check.

**Backend extension verification:** 49 backend tests and 3 compiled-startup tests passed; workspace typecheck and backend build passed. Seven new stream tests cover early selection delivery, switching, preflight skip, retry identity, refusal/exhaustion, invalid input, complex-task timeout and disconnect cancellation. Existing JSON regressions passed. No live provider calls were made. The user confirmed Postman progress/result events passed and approved the frontend extension.

**Frontend extension verification:** All 23 frontend tests passed; workspace typecheck and frontend build passed. Stream parsing covers split UTF-8/CRLF frames, safe terminal errors, incomplete streams, legacy JSON and cancellation. UI tests confirm selection/switching before results and stale-progress protection after Reset. A real browser against the isolated compiled backend and local mocked Groq/OpenAI endpoints confirmed early live messages, one browser POST, one call per provider, the actual final model, responsive layout and cleared history after Reset. No paid provider calls were made; existing Vite plugin deprecation warnings remain.

## 13. Interactive Jira authentication, project selection and story import

### 13.1 Agreed scope and existing behavior

The user selected the current Jira setup, the existing backend-configured site, and configured field mapping. Target the existing Jira Cloud REST v3 integration. Do not introduce Server/Data Center support, OAuth, arbitrary site URLs, or automatic model calls during Jira import.

Today, Connect JIRA uses one environment-configured email/project and an OS-stored token, returning up to 50 issues. The new flow will authenticate with the email and Jira API token entered by the user, list projects accessible to that account, retrieve stories from the selected project, and provide the selected story's form values. The new interactive flow must not read or overwrite the shared OS-stored token. The old `POST /api/jira/connect` remains available for existing API clients.

Order:

1. Update both implementation documents and obtain approval for JB1.
2. Complete JB1 through JB4, individually approved after tests and Postman checks.
3. Complete JF1 through JF3 in the frontend document, individually approved.
4. Complete JI1 and JI2 integration verification. No unapproved real account/provider calls.

Generation remains an explicit user action. Preserve required non-whitespace Story Title, Summary and Acceptance Criteria, optional Description/Additional Info, existing test-case responses, LangChain policy and live progress.

### 13.2 Backend flow in plain language

1. Read the Jira site from `JIRA_BASE_URL`; the browser cannot supply an alternative host.
2. Validate the submitted email/API token, then call Jira's `/rest/api/3/myself` using Basic authentication over HTTPS to verify account access.
3. On success, retain these credentials only in a short-lived backend memory session and return a random opaque session ID. Do not return the API token, account profile, or authorization header.
4. The browser sends that session ID as a Bearer header for subsequent Jira requests. This ID is a secret capability, not an application-wide login.
5. List accessible projects using Jira's paginated `/rest/api/3/project/search`.
6. Verify the chosen project is accessible, discover its issue types, and resolve the configured story type IDs/names. Search only that project and those story types through `/rest/api/3/search/jql`.
7. Fetch the selected issue's fields through `/rest/api/3/issue/{issueKey}`; verify the returned project and story type match the selection. Convert rich text to plain text and return only the fields needed by the form.
8. Expiry, disconnect or explicit session deletion drops the backend's references to the credentials. A backend restart invalidates all interactive sessions.

No fallback to the environment email/project, shared token, another account, or a different Jira site after interactive authentication fails.

### 13.3 Proposed structure and services

Follow the existing Node test runner and Express patterns; no new frontend Jira SDK or database dependency.

| Location | Responsibility |
| --- | --- |
| `backend/src/jiraClient.ts` | Preserve the legacy client contract; share safe HTTP/normalization logic where practical. |
| `backend/src/jira/interactiveJiraClient.ts` | Explicit session credentials; authenticate, page projects/stories and fetch issue details. Injectable HTTP transport for tests; no direct credential-store access. |
| `backend/src/jira/jiraSessionStore.ts` | Create, resolve, expire and revoke opaque sessions; bounded storage and cleanup. |
| `backend/src/jira/jiraSchemas.ts` | Strict API/configuration schemas and typed Jira response guards. |
| `backend/src/jira/jiraErrors.ts` | Safe typed status/code mapping without raw upstream bodies. |
| `backend/src/jira/storyMapping.ts` | Configured custom-field mapping and bounded Jira rich-text conversion. |
| `backend/src/routes/jira.ts` | Add interactive endpoints alongside the legacy connect endpoint; validate requests and return safe responses. |
| `backend/src/server.ts` | Wire session lifecycle, configured site and correlation/error handling without changing generation routes. |
| `backend/tests/jira-*.test.ts` | Focused client, session, mapping and HTTP-route tests, included in the backend test script. |

Extract helpers only where reused. Do not duplicate provider routing, create agents, or ask an LLM to interpret Jira fields.

### 13.4 Data structure, credential lifetime and isolation

No database is needed for this workflow. Use a backend memory map:

| Internal field | Purpose |
| --- | --- |
| Random session ID | Cryptographically random 32-byte identifier; Bearer capability, never logged. |
| Email and API token | Backend-only credential references used for this session's Jira requests. |
| Created/expiry timestamps | Fixed 30-minute expiry; no silent renewal. |
| Session-owned validated metadata | Minimal project/type/field metadata when needed; never shared between accounts. |

Cap active sessions at 100 and reject additional creation explicitly; remove expired entries periodically and on lookup. Session expiry/revocation prevents new requests; cancel active requests using that session where possible. JavaScript cannot guarantee secure erasure of strings; discard references without claiming memory wiping. Do not persist credentials, account email, story content, or session IDs to a database, OS credential store, browser storage or logs.

Memory sessions are appropriate only for the current trusted local/single-instance application. Multi-instance deployment would require sticky routing or an explicitly designed encrypted shared store. This change does not add application-user authentication or make the service production-ready.

### 13.5 New API contract and Postman sequence

Base URL: `http://localhost:8090`. All API responses use JSON. Except session creation, send `Authorization: Bearer <sessionId>`. Never put credentials/session IDs in a URL.

| Phase | Method and endpoint | Input | Success |
| --- | --- | --- | --- |
| JB1 | `POST /api/jira/sessions` | `Content-Type: application/json`; body `{"email":"<account email>","apiToken":"<Jira API token>"}` | 201: `{"sessionId":"<opaque secret>","expiresAt":"<ISO timestamp>"}` |
| JB1 | `DELETE /api/jira/sessions/current` | Bearer session header; no body | 204 after revocation |
| JB2 | `GET /api/jira/projects?startAt=0&maxResults=50` | Bearer session header; validated numeric paging | 200: `{projects:[{id,key,name}], pagination:{startAt,maxResults,isLast,nextStartAt?}}` |
| JB3 | `POST /api/jira/projects/:projectId/stories` | Bearer header; JSON `{}` or `{"nextPageToken":"<returned token>"}` | 200: `{stories:[{id,key,summary,status,issueType,url}], isLast, nextPageToken?}` |
| JB3 | `GET /api/jira/projects/:projectId/stories/:issueKey` | Bearer header; selected project ID and issue key | 200: `{story:{id,key,storyTitle,summary,acceptanceCriteria,description,additionalInfo,status,issueType,url}, missingFields:[...]}` |

Project pages use validated bounded `startAt` and `maxResults` (1-50). Story pages use Jira's opaque continuation token, scoped to the same project/session/query; do not treat the first 50 as the complete project. Reject malformed, oversized or out-of-context pagination inputs. A page fetch never triggers generation.

For manual verification, create a session with an approved test account, retain its ID only temporarily, list projects, select a returned project ID, fetch story pages, select a returned issue key, fetch details, then revoke the session. Do not export Postman collections/environments containing credentials or tokens. Each phase's implementation response will include its exact headers, payloads and expected failures.

### 13.6 Field mapping and story filtering

| Generation field | Jira source | Missing behavior |
| --- | --- | --- |
| Story Title | `fields.summary` | Blank, with missing-field notice; required validation remains. |
| Summary | Same `fields.summary` | Explicit intentional duplication, because Jira has no separate native title field. |
| Acceptance Criteria | `JIRA_ACCEPTANCE_CRITERIA_FIELD_ID` | Blank if unmapped or empty; user must complete it before generation. |
| Description | `fields.description` | Plain text or blank; optional. |
| Additional Info | `JIRA_ADDITIONAL_INFO_FIELD_ID` | Plain text or blank; optional. |

The custom-field configuration contains Jira field IDs such as `customfield_12345`, never values or secrets. Validate the configuration and requested field metadata. Operators can find IDs using Jira field metadata (`/rest/api/3/field`) with an approved test account; do not guess IDs from display names. Unconfigured optional mappings are valid but explicitly reported. A configured nonexistent or unsupported field type is a configuration error, not a successful fabricated value.

Support strings and Jira Atlassian Document Format (ADF) rich text. Preserve text, paragraph/hard breaks, headings and lists as plain text. Bound traversal depth, node count and output size; reject unsupported or oversized structures explicitly rather than returning raw JSON/HTML or silently truncating. Never render Jira HTML in the browser.

Resolve story types per project using configured `JIRA_STORY_ISSUE_TYPE_IDS` when supplied, otherwise configured exact type names (default `Story`). Standard/localized/custom names can differ; if no matching type exists, return an actionable configuration error instead of including Tasks/Bugs as stories. Verify configuration against the project's issue types. Query with validated identifiers, not arbitrary user JQL.

Generate human-viewable issue URLs from the configured site and validated issue key (`/browse/<key>`), not Jira's REST `self` URL.

### 13.7 Validation, errors, logging and monitoring

- Validate the configured HTTPS site; reject embedded credentials, query/fragment, redirects to another origin, and caller-supplied hosts. Do not send a token to an arbitrary URL. Use the existing supported Jira Cloud authentication setup; incompatible scoped-token/OAuth arrangements need a separate approved design.
- Validate nonempty email/token without echoing either in validation errors. Limit request bodies and token length; keep credentials out of request logging and error serialization.
- Validate session ownership, expiry, project access, story type, project/issue association and Jira response shapes. Do not accept a successful empty list when Jira returned malformed data.
- Use 10-second cancellable upstream timeouts. Cancel on client disconnect. Do not retry authentication errors; initially use no automatic Jira retries. Honor a bounded safe `Retry-After` in a returned 429 notice; let users retry manually.
- Use sanitized error codes: `JIRA_INVALID_REQUEST` (400), `JIRA_AUTH_FAILED`/`JIRA_SESSION_INVALID`/`JIRA_SESSION_EXPIRED` (401), `JIRA_FORBIDDEN` (403), `JIRA_NOT_FOUND` (404), `JIRA_RATE_LIMITED` (429), `JIRA_CONFIGURATION_ERROR`/`JIRA_INVALID_RESPONSE` (502), `JIRA_UNAVAILABLE`/`JIRA_SESSION_CAPACITY` (503), `JIRA_TIMEOUT` (504), `JIRA_INTERNAL_ERROR` (500).
- Return `{error,code,requestId,retryAfterSeconds?}`. Missing required draft values are notices on a successful detail response, not invented criteria. Keep generation error codes and validation unchanged.
- Log only operation, request ID, safe outcome/status and duration; never email, keys, authorization, session IDs, project names, issue keys, story content or raw Jira errors. Remove raw Jira-error leakage in shared paths touched by this implementation.
- Track login/project/story success/failure, timeout and 429 rates, duration and session expiry/capacity through sanitized local events. Durable collectors, alert thresholds, retention and ownership remain operator responsibilities.
- Require TLS outside localhost, restrictive CORS, application access controls and bounded login abuse protection before external exposure. Do not call this capability-based local session design enterprise authentication.

### 13.8 Backend phases and approval gates

#### JB1 - Authentication and temporary sessions

1. Add strict credential/site validation, safe Jira HTTP errors and an injectable authentication call.
2. Add bounded expiring memory sessions, session resolution, revoke endpoint and cancellation/cleanup.
3. Add only session create/delete APIs. Preserve legacy connect and all generation contracts.
4. Test successful/failed login, missing/invalid fields, safe errors/logs, missing/expired/revoked sessions, capacity, timeout and account isolation with mocks.

**Gate:** Backend tests, typecheck/build pass; user confirms Postman session creation and revocation with an approved account and explicitly approves JB2. No project or story API implementation yet.

#### JB2 - Accessible project discovery

1. Add the paginated projects endpoint using the interactive session's account.
2. Validate project identifiers and membership/access; handle no-project accounts and session failure.
3. Test multiple pages, explicit empty results, malformed upstream data, forbidden access, timeout/429 and isolation. No account/project fallback.

**Gate:** Automated checks pass; user confirms Postman returns the correct account's accessible projects and paging, then approves JB3.

#### JB3 - Project stories and selected-story mapping

1. Add project-scoped story-type discovery and paginated story listing.
2. Add selected-story details, ADF conversion and configured custom-field mapping.
3. Test project scoping, type filtering, paging, cross-project issue rejection, missing criteria, plain/ADF text, unsupported/oversized data and safe failure handling.

**Gate:** Automated checks pass; user confirms Postman story lists/detail values for an approved project, including missing-field behavior, then approves JB4.

#### JB4 - Backend regression and frontend handoff

1. Run all backend tests, workspace typecheck, backend build and compiled startup; recheck legacy connect and JSON/streaming generation.
2. Verify safe account isolation, expiry and cancellation across the workflow; document tested limits and mappings.
3. Provide finalized endpoint examples and approved test-account evidence without credentials/content.

**Gate:** All backend phases verified, Postman flow passed, and explicit approval to start JF1. No frontend changes before this gate.

**Implementation status:** JB1-JB3 are implemented and approved. JB4 backend regression and handoff is complete:
- 69 backend tests passed.
- Workspace typecheck passed.
- Backend build passed.
- 3 compiled-startup tests passed.
- 2 compiled-backend integration tests passed.
- Interactive Jira login, project discovery and project/story detail APIs preserve the legacy Jira and generation contracts.
- Credentials, session IDs and story content are not included in safe logs or error responses.

Approved backend handoff endpoints:
- `POST /api/jira/sessions`
- `DELETE /api/jira/sessions/current`
- `GET /api/jira/projects`
- `POST /api/jira/projects/:projectId/stories`
- `GET /api/jira/projects/:projectId/stories/:issueKey`

Frontend implementation may now start at JF1 only after explicit frontend approval.

**I3 live smoke evidence:** Groq passed with usage reported; OpenAI passed with usage reported; Anthropic remained disabled. Provider smoke used synthetic content only. Production rollout requires separate operational/security approval and environment owner sign-off.

Hand off the implemented endpoint contract, supported error codes, configuration instructions, approved model list, known smoke-test blockers, and passing backend test evidence to the frontend work. Continue with `FRONTEND_ARCHITECTURE_AND_IMPLEMENTATION_PLANNING.md`; its final integration phases run only after the backend and frontend phases have passed.
