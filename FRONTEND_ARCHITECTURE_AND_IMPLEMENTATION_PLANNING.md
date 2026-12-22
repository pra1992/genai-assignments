# Frontend architecture and implementation plan: live routing and interactive Jira

**Status:** Model routing and live visibility are implemented; earlier baseline descriptions below are historical. The new interactive Jira requirement is documented in section 9 and is not implemented yet. Section 9 supersedes earlier statements that Jira import is out of scope. Start JF1 only after new backend phases JB1-JB4 pass and the user approves. Each frontend/integration phase also requires verification and approval before the next.

## 1. Original application baseline (historical)

This section records the pre-LangChain UI inspection. Later verification sections describe completed routing/live visibility; section 9 replaces the original no-import scope for Jira.

`frontend/src/App.tsx` currently owns the user-story form, Jira display, generation loading/error state and expandable test cases. `frontend/src/api.ts` sends JSON to the Express API, using `VITE_API_BASE_URL`. `frontend/src/types.ts` describes the request, response and Jira story.

The **Connect JIRA** button lists recent issues. Selecting a story is not currently connected to test generation: users enter the story title, summary and acceptance criteria themselves. This plan preserves that behavior and does not add a Jira story-import feature.

The form calls `POST /api/generate-tests`; the result has `cases`, optional `model`, and required numeric `promptTokens` and `completionTokens`. Existing UI already renders model/token information when available. It currently has no concept of provider, route, fallback or a structured error. Secrets and routing decisions remain on the backend.

## 2. Target user experience

1. The user completes the same form and selects **Generate Test Cases**.
2. The browser sends the existing request to the backend. The backend decides complexity, chooses an approved eligible model and, if needed, switches provider.
3. While waiting, show the existing loading state and prevent duplicate submissions. Do **not** claim a switch is happening in real time: the API is synchronous and returns routing information only when it finishes.
4. On success, preserve the current expandable test cases and show actual provider/model and an understandable status, e.g. “Generated with OpenAI” or “Generated using an alternative provider.” Optionally show the safe reason as “service busy,” “service unavailable,” “request size,” or “response could not be validated.”
5. On failure, retain the form input and show an actionable safe message with the request ID where supplied. Do not show raw provider responses. Users can retry manually when appropriate; the browser must not automatically resubmit a billable generation request.
6. Keep Reset and Jira behavior intact. No API key, arbitrary model override, routing policy editor, or frontend provider SDK is introduced.

The backend's configured policy is the source of truth. The user does not select models in this first release; administrators configure eligible models server-side. Manual selection and importing Jira stories require separate requirements and security design.

## 3. Frontend data flow

```mermaid
flowchart LR
  User[User] --> Form[Existing story form]
  Form --> Client[api.ts]
  Client -->|POST story fields| API[Existing Express generation API]
  API -->|cases + optional routing| Client
  API -->|safe error + request ID| Client
  Client --> State[App state]
  State --> Cases[Expandable cases]
  State --> Info[Actual model / fallback status]
  State --> Error[Actionable error]
  User --> Jira[Existing Jira button and list]
```

The browser does not call Groq, OpenAI, Anthropic or Jira directly. `VITE_*` settings are public browser configuration; they must never contain provider or Jira credentials.

## 4. Proposed files and responsibilities

| Location | Planned change |
| --- | --- |
| `frontend/src/types.ts` | Add optional `routing` response metadata and typed safe error codes matching the implemented backend contract; preserve old fields. |
| `frontend/src/api.ts` | Keep `generateTests` request shape; parse safe structured errors including HTTP status, code, request ID and optional retry delay. Handle non-JSON/network errors without exposing raw bodies. Do not add automatic retries. |
| `frontend/src/App.tsx` | Preserve form, Jira, result expansion and reset behavior; display generation status, actual model/provider, fallback details and structured error messages. Prevent stale requests updating a reset or newer result. |
| Existing/new focused frontend tests | Add only tests for the new routing, error and cancellation behavior, plus necessary regression coverage. A frontend test runner is not currently configured; choose one compatible with Vite/React during implementation. |

Avoid adding components, state-management libraries, frontend provider packages, or new API endpoints unless the implementation proves they are necessary. Follow the existing styling and layout.

## 5. Backend contract the UI consumes

### Request

`POST /api/generate-tests` continues to accept `storyTitle`, `summary`, `acceptanceCriteria`, optional `description`, and optional `additionalInfo`. Add no client-supplied provider, key, model or fallback list. Apply the same visible length limits as the backend configuration, but the backend is authoritative; handle server rejection even when the UI passes validation.

### Success

`cases`, `model`, `promptTokens`, and `completionTokens` retain their existing types. The new optional `routing` object contains:

| Field | UI behavior |
| --- | --- |
| `provider` and `model` | Show the actual successful provider/model, not the original preferred candidate. |
| `complexity` | Optional explanatory detail: simple or complex. Do not imply the classifier is an expert assessment. |
| `fallbackUsed` | Display an alternative-provider/model notice only when true. A same-model retry or preflight skip is not a fallback. |
| `fallbackReason` | Optional safe enum: `rate_limit`, `unavailable`, `timeout`, `context_limit`, `invalid_output`, `provider_configuration`. Map to human-readable text; never show raw upstream messages. |
| `attemptCount` | Optional diagnostic detail; avoid alarming users when retries succeed. |
| `usageAvailable` | If false, show “Usage unavailable,” not the compatibility zeros as measured tokens or cost. |
| `requestId` | Show on error and optionally in an expandable diagnostic section after success. |

When `routing` is absent, continue to render the existing top-level model and token counts as legacy information. For old backend responses there is no reliable way to distinguish a real zero from its historical missing-usage default: label legacy usage as “reported/legacy usage” and do not claim it is verified. Never invent provider, fallback, token count or estimated cost.

### Errors

The backend keeps `error` and may add `code`, `requestId`, and `retryAfterSeconds`. Use known codes to choose a friendly message and fall back to a safe generic message for unknown codes, network errors, or non-JSON responses. Preserve a safe server-provided `error` for legacy backend compatibility only if it is trusted by the finalized backend contract; never display raw transport/provider bodies.

| Backend outcome | Suggested message/action |
| --- | --- |
| `INVALID_REQUEST` / 400 | Correct the highlighted or described input. |
| `ROUTING_NOT_ALLOWED` / 403 | Generation is not permitted for the configured providers; contact the operator. |
| `CONTEXT_LIMIT` / 413 | Story is too long for available approved models; shorten it without omitting important criteria. |
| `CONTENT_REFUSED` / 422 | The request could not be processed under the provider's content policy; do not automatically resubmit with a different provider. |
| `RATE_LIMITED` / 429 | Service is busy; try again later. Show bounded retry delay only when provided. |
| `INVALID_MODEL_OUTPUT` / 502 | A valid test-case response could not be produced; try again. |
| `PROVIDERS_UNAVAILABLE` / 503 | Generation is temporarily unavailable; try later. |
| `GENERATION_TIMEOUT` / 504 | Generation timed out; try again later. |
| `INTERNAL_ERROR` / 500, unknown or network error | Generation failed; try later and provide the request ID to support if available. |

Confirm the implemented backend contract before frontend development, including the policy-denial and refusal codes. Jira errors remain in their current separate workflow.

## 6. State, validation, logging and accessibility

- Maintain clear idle/loading/success/error states. A new request must not display a previous result as if it were the new one; either clear the old result on submit or clearly mark it stale. Preserve form contents after a failure.
- Prevent duplicate submits while loading. On reset or unmount, abort the browser request when possible and invalidate its response using a request identity; a late success/error must not repopulate cleared state. Aborting does not guarantee that an upstream provider stopped or did not charge; the backend handles its own cancellation.
- Keep current required-field checks, add backend-aligned limits, and announce validation errors accessibly. Server-side validation remains authoritative.
- Use a visible text notice and accessible status/live region for success or fallback, and an alert for errors. Ensure keyboard operation, color-independent meaning, and responsive layout.
- Avoid logging story text, generated cases, credentials, raw upstream errors or request bodies in the browser. Do not add third-party analytics/tracing by default. If any telemetry is later approved, collect only sanitized event names and correlation identifiers under the agreed privacy policy.
- Do not add browser persistence or a frontend database. Form/result state remains in memory. Do not use localStorage for provider settings or secrets.

## 7. Frontend implementation phases — start only after backend completion

### F1 — Contract and test foundation

1. Obtain the actual backend contract, safe error codes, request-size limits and backend test evidence. Check that the backend is complete before changing the frontend.
2. Introduce/update TypeScript types for additive routing metadata and structured errors, retaining old response compatibility. Keep unknown metadata and unknown error codes safe.
3. Choose the smallest compatible frontend test setup; mock the backend at the HTTP boundary.

**Gate:** Frontend typecheck succeeds; tests prove new and legacy success payloads can be consumed without a provider SDK or secret in browser configuration.

**F1 verification snapshot:** Two frontend HTTP-boundary contract tests passed for legacy and routed success responses. Frontend typecheck and production build passed; the build reported Vite plugin deprecation warnings. No provider SDK, browser credential, or new API endpoint was added. Structured error behavior, cancellation, and routing presentation remain for F2 and F3.

### F2 — API handling and state safety

1. Update `api.ts` to retain HTTP status, recognized error code, request ID and bounded retry delay; handle non-JSON error bodies and network failures safely. Do not automatically retry.
2. Wire cancellation/request identity so reset, unmount and later requests cannot be overwritten by stale responses. Preserve typed Jira behavior.
3. Keep loading and duplicate-submit behavior consistent; retain user input on errors and avoid stale results masquerading as current.

**Gate:** Tests cover structured and legacy errors, unknown codes, non-JSON/network errors, reset during a pending call, late responses, duplicate submit, and no automatic second POST.

**F2 verification snapshot:** Ten frontend tests passed, including HTTP-mocked error cases and DOM tests for duplicate submission, reset, late results, unmount and retained input on failure. Workspace typecheck and frontend production build passed. Tests reported an existing React list-key warning; the build reported Vite plugin deprecation warnings. User approval is required before F3.

### F3 — UI presentation and accessibility

1. Render actual provider/model, fallback notice and safe reason when `routing` exists; do not show a fallback notice for the first successful candidate or a same-model retry.
2. Display token counts only under the usage rules in section 5; handle missing metadata and legacy response without crashes.
3. Display actionable safe error plus request ID; align visible validation/size guidance with the backend. Keep results expandable and Jira and Reset interactions unchanged.
4. Verify keyboard, screen-reader status announcements, responsive layout and color-independent warnings.

**Gate:** Focused UI tests cover normal success, fallback, missing usage, old payload, validation, errors, accessible notices, Jira display and reset. Run frontend typecheck and production build. Finish all frontend phases before the integration phases.

**F3 verification snapshot:** All 15 frontend tests passed, including routed and legacy results, every known fallback reason, unavailable usage, safe errors, required validation, case expansion, Jira and reset. Workspace typecheck and frontend production build passed; Vite plugin deprecation warnings remain. A local browser check with an intercepted synthetic response verified the fallback notice, keyboard expansion, accessibility status semantics and no page-level horizontal overflow at mobile and desktop viewport sizes. This was not a test with an actual screen reader or a live provider. User approval is required before integration.

## 8. End-to-end integration phases — backend first, then frontend

### I1 — Connect and verify contracts

1. Run the completed backend and frontend locally using the repository's documented workspace commands and the correct `VITE_API_BASE_URL`. Set provider secrets only in backend environment/secret storage.
2. Use synthetic story data. Verify health, Jira connection in a safe test account when available, form validation, normal generation, actual provider/model display, expandable test cases and reset. Jira list and manually entered story remain independent.
3. With Groq-only configuration, confirm an existing frontend or legacy-shaped API client still works; check that a new frontend also renders a response with no routing metadata.

**Gate:** Requests and responses match the shared contract; no secrets or story content appear in browser or backend logs.

**I1 verification snapshot:** A local browser exercised the actual frontend and isolated compiled backend against a synthetic local Groq-compatible service. Health, validation, routed generation, actual provider/model, case expansion, legacy-response rendering and reset passed. An automated compiled-backend test also restarted on the same port with routing disabled and verified the legacy contract, equal results and token counts, and synthetic log redaction. No synthetic story or credential marker appeared in the browser console during the checked generation. Jira list behavior was verified with a mocked response in the local browser; the user separately confirmed a real Jira test passed using an approved test account. Live provider smoke tests remain unverified.

### I2 — Prove switching and failure handling deterministically

1. Run the backend fake-provider test suite from section 11 of the backend plan, including complexity boundaries, 429, timeout/unavailability, context preflight/overflow, invalid model output, all-failed, 401/403, refusal, cancellation and retry-budget enforcement.
2. Drive the actual frontend against a controlled test backend or intercepted responses for: normal first candidate, fallback success with each safe reason, unknown usage, context rejection, exhausted rate limits, all providers unavailable, deadline, and a late response after reset.
3. Assert the displayed provider is the one that actually succeeded, fallback notices appear only when appropriate, no fabricated cases are shown on errors, and no extra POST occurs.

**Gate:** Exact provider call counts/order and frontend state/metadata assertions pass; no live provider outage or real 429 is required.

**I2 verification snapshot:** All 42 backend tests and 16 frontend tests passed. Backend tests cover candidate order, attempt budgets, rate limits, unavailability, context, 401/403 configuration failures, refusal and cancellation using fake adapters or local HTTP mocks. A real browser exercised 13 intercepted success/error scenarios plus a late response after reset; it verified all six fallback reasons, actual provider display, unavailable usage and exactly one browser POST per scenario. No live outage or real provider request was used. User approval is required before I3.

### I3 — Approved smoke, rollout and rollback

1. With explicit provider/data approval, configured keys and synthetic inputs, run one low-cost smoke generation per enabled provider. Confirm the configured model is available and usage is labeled correctly. Do not transmit real Jira content to an unapproved provider.
2. Review latency, failure/fallback counts, cost estimates and sanitized logs; verify no frontend keys and no content capture in telemetry. Exercise the backend feature-flag rollback without triggering a second call for an in-flight request.
3. Run root `npm run typecheck`, backend build/tests and frontend build/tests. Document known blocked provider smoke tests; do not claim production readiness if approval or credentials are missing.
4. Update operational documentation with enablement, configuration, expected errors, support correlation ID, monitoring and rollback. Roll out incrementally and monitor.

**Release gate:** Backend, frontend and integration checks pass; all enabled providers have approved smoke evidence; security/data policy and operational owners approve rollout. Switching is enabled only for providers explicitly approved by the operator.

**I3 offline verification snapshot:** Workspace typecheck, both builds, 42 backend tests, 16 frontend tests, 3 compiled-startup tests and 2 compiled-backend integration tests passed. The rollback test also stopped a routed request in flight and verified no automatic replay after restarting in legacy mode. Vite plugin deprecation warnings remain. The user chose to run live synthetic provider smoke tests personally; results and production operational/security approvals are still pending. No rollout has been performed.

### Live routing visibility extension

The backend now streams server-confirmed selection, switching and same-model retry events when requested. After the user confirmed the backend Postman check and approved frontend work, the frontend was connected using a single cancellable POST. During generation it displays the latest actual provider/model and task complexity, including a safe switching reason. A "LangChain model routing" history remains with the outcome and clears on Reset or a new request. Legacy JSON and existing Jira/results workflows remain supported; no automatic reconnection or billable retry is added.

**Verification:** 23 frontend tests passed, plus workspace typecheck and frontend build. An isolated local browser-to-compiled-backend check with mocked Groq 429 and OpenAI success verified both live messages before the result, exactly one browser POST and one call per provider, actual final model, mobile/desktop layout and Reset. Live provider smoke evidence and production approvals remain separate pending gates.

## 9. Interactive Jira login, project/story dropdowns and form autofill

### 9.1 User journey, explained step by step

This is the new agreed behavior, not code implemented by this document:

1. Select **Connect JIRA**. Open an accessible dialog asking for the account email and **Jira API token** (the "Jira key" means an API token, not a project key or password). The site stays backend-configured; no URL field is added.
2. Submit once. The backend verifies the account and returns a short-lived session ID. Clear the token input after the attempt; retain email only while this dialog needs it. Do not remember credentials between page loads.
3. On success, load a **Project** dropdown showing projects that account can access. Show loading, empty, expired-session and safe error states explicitly.
4. Select a project. Load a **User Story** dropdown labeled with issue key/number and summary, for example `PROJ-123 - Story summary`. Add "Load more" when another page exists; do not imply the first page contains every story.
5. Select a story. Fetch details before applying them. If the form already contains values, ask for confirmation before replacing all five fields. Cancel leaves the current form and selected story unchanged.
6. Fill Story Title and Summary from Jira Summary, Description from Jira description, and Acceptance Criteria/Additional Info from the configured custom fields. Missing values are blank with a visible notice.
7. Keep fields editable. The user completes missing mandatory values and explicitly selects **Generate Test Cases**. Selecting a story never sends it to an LLM or triggers a paid generation.
8. Preserve live LangChain progress, final provider/model, results, expansion and existing validation. **Reset** aborts pending requests, clears selections/form/results/history and locally clears the Jira session, requesting backend revocation when available.

There is no automatic login with the old shared token if interactive login fails. The old backend connect endpoint remains for legacy API clients; the new UI uses the interactive APIs only.

### 9.2 Frontend structure and API responsibilities

| Location | Planned responsibility |
| --- | --- |
| `frontend/src/types.ts` | Session expiry, project page, story page/detail and safe Jira error types; keep generation types intact. |
| `frontend/src/api.ts` | Session create/revoke, project paging, story paging/detail; Bearer header supplied per call; typed safe errors, AbortSignal and no automatic retries. |
| `frontend/src/App.tsx` | Own session/project/story selection and form import state; wire Reset and preserve generation request identity/live progress. |
| `frontend/src/components/JiraConnectionDialog.tsx` | Small accessible credential-entry dialog, if extraction keeps the existing large App clear; no provider logic or persistence. |
| `frontend/tests/` | Mocked HTTP and DOM tests for authentication, selection, import, mandatory validation, cancellation, safe messages and regression. |

Reuse existing styling and test tooling. No Jira SDK, state-management framework, frontend database or new analytics package.

The endpoint contracts, safe error codes, pagination and mapping source are authoritative in backend section 13. Generation requests remain exactly the existing five story fields; never include the API token or Jira session ID in them.

### 9.3 State and credential lifecycle

Use independent states for authentication, projects, stories, detail loading and generation rather than one ambiguous loading flag.

- Session: opaque ID and expiry held only in memory; do not display it or write it to localStorage/sessionStorage, URLs, logs or analytics.
- Credentials: email/token stay only in dialog memory during entry; token uses a password input and is cleared after each authentication attempt and dialog close.
- Project selection: retain validated ID/key/name for the connected session. Changing projects invalidates old story pages, selected issue metadata and pending detail requests.
- Story selection: distinguish a requested dropdown value from the confirmed imported issue. Commit its key and form values together only after successful fetch and any replacement confirmation.
- Draft: preserve manual editing and keep missing fields blank; never invent acceptance criteria or use an LLM to fill them.
- Progress: keep the existing active-generation identity and live routing state. Disable account/project/story changes while generation is active; Reset remains available to abort.

Changing projects clears Jira story selection/provenance but preserves the current draft until the user confirms another import. Clearly state that the preserved form is no longer associated with a selected Jira story. New-account login similarly must not silently associate an old draft with the new account. Reset is the explicit clear-all action.

On expiry or Jira 401, clear session/project/story selection and show "Reconnect to Jira"; preserve the editable draft. No automatic login or credential resend. On project access denial, show a safe message without falling back to another project/account.

Abort and invalidate old authentication/project/story/detail requests on changed intent, reset or unmount. A late response must not reconnect, repopulate the form, mix pages across projects, or alter a newer selection. Disable duplicate requests using request identity, not just a rendered disabled button.

Reset clears local state immediately. A failed revocation must be surfaced with a safe notice; the backend's short fixed expiry limits residual lifetime. Closing/reloading a page loses the session locally; backend expiry remains the cleanup guarantee, not an unsupported claim that unmount securely erased server credentials.

### 9.4 Field mapping and mandatory validation

| Form field | Autofill rule | User action if absent |
| --- | --- | --- |
| Story Title | Jira Summary | Enter a non-whitespace title. |
| Summary | Same Jira Summary | Enter a non-whitespace summary. |
| Acceptance Criteria | Configured Jira custom field | Enter criteria; Generate is blocked until non-whitespace. |
| Description | Jira description converted to plain text | Optional; user can edit. |
| Additional Info | Configured custom field converted to plain text | Optional; user can edit. |

The duplication of Jira Summary is intentional and explained beside the imported-story notice. No title/summary splitting heuristic. Missing-field notices must distinguish unavailable custom-field mapping from fields the user needs to complete. Always replace optional fields too after a confirmed import so old story values cannot leak into a newly imported story.

Keep the existing required checks and backend-configured size guidance. A large imported story can still be rejected by generation; never silently truncate it to make validation pass. Server-side validation remains authoritative.

### 9.5 Accessibility, errors and privacy

- Dialog: labeled email/API-token inputs, meaningful submit/cancel buttons, keyboard focus entry/trap/restore, Escape closes, accessible busy state and error alert.
- Dropdowns: explicit labels, disabled/loading states, placeholder options and keyboard selection. Loading/empty states must not masquerade as authentication failure.
- Import confirmation: accessible cancel/replace choice; show which issue will replace the form without exposing unrelated account information.
- Use status regions for login/project/story loading and import completion; alerts for safe failures. Retain existing live-routing announcements and keyboard-expandable test cases.
- Show only known safe Jira messages and an opaque request ID when provided. For 429, show a bounded retry delay; no automatic retries. Non-JSON/network/unknown errors use safe generic messages.
- Render imported text through React text fields, never HTML. No story text, Jira email/token, session ID, raw errors or request bodies in browser logs.
- Browser requests go to the app backend only. The Jira site is not a public frontend credential setting; no new secret `VITE_*` variables.

### 9.6 Frontend phases - only after JB1-JB4

#### JF1 - Interactive login and safe session API

1. Add finalized types/API methods and safe Jira error mapping, preserving generation and legacy JSON/SSE support.
2. Replace the Connect JIRA action with the credential dialog and temporary in-memory session handling.
3. Wire logout/reconnect/expiry and Reset revocation; no project/story import implementation yet.
4. Test login success/failure, token clearing, no persistence/logging, duplicate submission, expiry, reset/unmount and late login responses.

**Gate:** Frontend tests, typecheck and build pass; user verifies login/reconnect UI with an approved account and approves JF2.

#### JF2 - Project/story discovery and confirmed autofill

1. Add project paging and the account-scoped Project dropdown.
2. Add project-scoped story pages/dropdown and selected-detail loading.
3. Add replacement confirmation, exact five-field import and missing-field notices; preserve editable fields and required behavior.
4. Test paging, empty projects/stories, stale responses, account/project changes, cancellation, replacement cancel/confirm, missing criteria and no automatic generation.

**Gate:** Automated tests pass; user confirms project/story selection and accurate field import, then approves JF3.

#### JF3 - Workflow safety and accessibility regression

1. Verify login/expiry/reset and the complete draft/import/generate lifecycle together.
2. Confirm imported stories use the unchanged generation API and live LangChain status, without Jira credentials attached.
3. Verify keyboard/dialog/dropdown behavior, status/alerts, mobile/desktop layouts and graceful safe failure states.
4. Run frontend tests, workspace typecheck and frontend production build.

**Gate:** User accepts UI behavior and approves JI1. No integration rollout before this approval.

### 9.7 Integration phases

#### JI1 - Deterministic full workflow

Run the real frontend and backend with local mocked Jira endpoints. Verify login -> accessible projects -> story pages -> confirmed five-field autofill -> missing required-field correction -> explicit generation -> actual live model status -> final cases -> Reset/revocation.

Test wrong credentials, denied/cross-project issue, custom fields/ADF, expiry, malformed upstream responses, 429/timeouts, cancellation, stale selection and exactly one user-triggered generation POST. Check account isolation and that no credentials are sent to model providers or logged.

**Gate:** All automated and browser checks pass; user approves JI2.

#### JI2 - Approved account verification and handoff

With user-authorized Jira test-account access, verify actual project visibility, story type configuration, custom-field mappings and editable imported values. Use only approved synthetic/test content for any generation; do not send real project stories to a provider without explicit data approval.

Run backend/frontend tests, builds/typecheck and existing generation/startup/rollback checks. Record safe status evidence and remaining operational limits. Preserve legacy API compatibility and document restart, session expiry/reconnect and field configuration.

**Gate:** User confirms Postman and UI results, provider/data and operational approvals are complete where needed, and accepts the final workflow. No implicit production deployment.

**Handoff status:** Backend JB1-JB4 is complete and approved. The interactive Jira backend contract is ready for frontend JF1:
- Session create/revoke, project paging and story list/detail endpoints are implemented.
- Story details contain editable generation fields and `missingFields`.
- The frontend must keep Jira credentials and session IDs in memory and never add them to `VITE_*` settings.

JF1 is the next approved implementation phase.

**I1-I2 status:** Synthetic end-to-end Jira/import/generation verification and deterministic fallback validation passed. **I3:** Groq and OpenAI live synthetic smoke passed with usage; Anthropic remains disabled. No production rollout is claimed until operational/security approval.

**Deployment scope update:** The user reported an Anthropic live smoke failure classified as `provider_configuration` and chose Groq and OpenAI as the active providers. Anthropic remains an optional adapter with mocked coverage; disable its model entries and require live smoke success only for enabled providers. Groq and OpenAI live status lines have not yet been supplied, so their live verification remains pending.
