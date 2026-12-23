# Frontend architecture and implementation plan

## 1. Purpose and current application

This document is a plan only. It does not change application code or connect the frontend to the new backend. Complete and obtain approval for all backend phases B0–B6 in the companion backend plan before beginning frontend implementation. Integrate the frontend and backend only in the final phase F2.

| Current area | What the user can do today |
|---|---|
| React UI | Vite serves a React/MUI application; `client/src/App.jsx` hosts the screens and notistack notifications. |
| Jira workflow | `client/src/components/data/ConvertToJson.js` lets a user ingest a Jira story, select it, choose automatic or 1–50 cases, generate via the existing Jira endpoint, and view a table. |
| Prompt workspace | `client/src/components/processing/PromptSchemaManager.js` supports a free-text user story, prompt/schema controls, a browser-orchestrated RAG pipeline, a without-RAG baseline, comparison, and browser-local result caching. |
| Review | The inspected generation screens display cases; an approve/reject/edit workflow with persistent user feedback was not found. Recheck before implementation, and preserve any existing functionality if found. |
| Network | Vite proxies relative `/api` requests to Express in development. The Jira workflow uses the API base, while parts of the prompt workspace currently call localhost directly. Do not rewrite existing calls as part of this feature. |

The existing UI and endpoints stay available. Add a distinct, clearly labeled persistent-generation workspace and launch points without changing existing generation, comparison, review, or local-storage behavior. Existing cases remain read-only in their original screens.

## 2. User journey

1. Open the new persistent workspace and choose **new conversation** or an existing conversation from history. A conversation is private to the authenticated owner; for local-only development it belongs to the configured local principal.
2. Select either a free-text story/query or an already ingested Jira story. Choose RAG generation or an explicitly labeled without-RAG baseline. Choose automatic case count or a whole number from 1 to 50. Clearly explain that Jira stories must first be ingested using the existing workflow.
3. Submit the request and see pending/generating/completed/failed status. Display actual provider/model, generation time, and any fallback or context warning when returned by the backend.
4. Inspect the generated cases in the familiar ID, title, module, priority, type, preconditions, steps, and expected-results format. Display stable case identity separately from the legacy `TC_` display ID where necessary.
5. For each generated case, approve, reject with a reason, or edit its fields. Explain that editing creates a new pending version and retains prior decisions. Show save progress, errors, current state, and version conflicts; do not mark a review saved until the server confirms.
6. Select feedback and request a revision. Show the prior and new execution, selected feedback, iteration and case versions; do not replace the earlier results or imply that a revision is approved.
7. Refresh the browser or return in a later session: load conversation history and prior executions from the backend. Never present browser-local cache as persisted server memory.

## 3. Proposed frontend organization

Proposed paths are additions; final names should follow existing conventions.

| Proposed location | Responsibility |
|---|---|
| `client/src/components/persistentGeneration/PersistentGenerationWorkspace.js` | Page composition, source/mode selection, progress, and conversation selection. |
| `client/src/components/persistentGeneration/ConversationHistory.js` | Paginated owned conversation and execution history. |
| `client/src/components/persistentGeneration/CaseReview.js` | Generated-case table, review controls, edit form, feedback, and version/conflict display. |
| `client/src/components/persistentGeneration/RevisionView.js` | Feedback selection and prior/new iteration comparison. |
| `client/src/services/persistentGenerationApi.js` | Relative API calls, errors, request idempotency keys, and pagination. Created against a mock contract first; wired to the backend only in F2. |
| `client/src/components/persistentGeneration/__tests__/` | Focused UI/contract tests using the test tooling approved in F0. |

Reuse MUI, existing theme, and notistack. Add a clearly gated navigation entry through the app's existing navigation, without replacing existing screens. Avoid duplicating an existing review component if the F0 recheck finds one; use it unchanged where appropriate.

## 4. Backend interface and state

All calls use relative `/api/v1/persistent-generation` paths. Never put API keys, MongoDB credentials, or trusted owner IDs in the browser. Identity comes from the approved backend authentication mechanism, or the explicitly trusted local-only backend configuration.

| UI action | Backend contract |
|---|---|
| Start/list/open conversation | `POST /conversations`, `GET /conversations`, `GET /conversations/:conversationId`. |
| Generate/revise | `POST /conversations/:conversationId/executions` with an idempotency key, source, mode, count, and when revising, parent execution/version and selected feedback IDs. |
| Check progress or reopen result | `GET /conversations/:conversationId/executions` and `GET /conversations/:conversationId/executions/:executionId`. |
| Approve/reject/edit | `POST /conversations/:conversationId/executions/:executionId/cases/:caseRecordId/reviews` with action, relevant feedback/edited fields, expected case version and idempotency key. |

The backend returns 201 when completed or 202 when processing. If processing continues, poll with a bounded interval and stop on completion, failure, unmount, or explicit cancellation of polling. A browser navigation does not imply server cancellation. On an uncertain timeout, look up the same execution or retry with the **same** idempotency key; use a new key only for a new intentional operation. Never start duplicate work because a response was lost.

Keep UI state distinct for conversation, execution, and case version; preserve user-entered feedback on recoverable errors. Handle 400 with actionable field errors, 401/403 with access guidance, 404 as unavailable, 409 with a reload/compare option, 413 with size guidance, 429 with server retry timing, and 502/503/504 with a safe retry action. Do not silently display stale or unsaved data as successful.

## 5. Validation, accessibility, and observability

- Validate required source, mutually exclusive free-text/Jira inputs, mode, custom count 1–50, feedback reason for rejection, and edited required fields. Mirror server limits supplied in the approved contract; the backend remains authoritative.
- Clearly mark the difference between no retrieved examples, a retrieval failure, and an intentional baseline. Show fallback provider/model and truncation warnings; never imply a failed save or retrieval succeeded.
- Keep keyboard navigation, accessible labels, visible focus, screen-reader announcements for async status, readable contrast, and responsive tables/forms. Require confirmation before discarding unsaved edits.
- Show sanitized error messages and correlation IDs where provided. Never log full user stories, generated cases, feedback, tokens, or credentials to the browser console. Use server metrics as the primary source for production monitoring.
- Only the final integration phase may make real calls to the new backend. Until then, use a local mock adapter with contract-shaped fixtures that contain no real user data. Do not connect it to existing endpoints as a workaround.

## 6. Phase-by-phase delivery and approval gates

Stop after every phase, show the user the outcome and test evidence, and wait for explicit approval. F0 starts only after backend B6 is complete and approved. F2 is the last phase and the only backend-to-frontend integration phase.

### F0 — Frontend discovery and contract approval

- Recheck the existing Jira and prompt workspaces and verify whether review/edit/feedback features have appeared since this plan. Explain the current flows and the new workspace to the user; preserve anything already implemented.
- Review the completed backend API, authentication/local-only mode, response and error shapes, approved case states, count limits, and the navigation location. Select the smallest appropriate test setup; no client test script currently exists.
- **Test:** Capture the existing frontend build and a short manual baseline of the existing generation/comparison screens, identifying any pre-existing failures.
- **Gate:** Get user approval of the user journey and contract before adding UI.

### F1 — Standalone frontend using mocks

- Add the feature-gated workspace, conversation/history presentation, generation controls, case review/edit forms, and revision comparison. Use mock services only; do not make calls to the new backend.
- Support loading, success, empty, expired/failed, fallback, rate-limit, conflict, and unsaved-edit states. Keep old screens and behavior unchanged. Allow the user to inspect the new experience without real data.
- **Test:** Build the client; run focused component tests for input validation, review transitions, feedback selection, conflict handling, keyboard access, and mocked persistence across navigation. Confirm existing navigation and comparison remain intact.
- **Gate:** Demonstrate the mock workflow and request approval before real integration.

### F2 — Final backend-to-frontend integration and end-to-end acceptance

- Replace the mock adapter with the approved backend API adapter behind the feature flag. Connect new workspace navigation/launch points for both free-text and Jira sources without rerouting or modifying existing endpoints. Keep baseline and RAG modes clearly separated.
- Test a new conversation, both source types, provider/model metadata, a case rejection and edit, feedback-selected revision, a refresh and backend restart, and loading prior history. Confirm Groq and OpenAI through separately authorized provider smoke tests; do not display provider secrets.
- Exercise rejected/unauthorized access, persistence outage, provider failure and fallback, 429, stale case version, duplicate submission, and network interruption. Verify no duplicate generation or lost feedback; confirm existing Jira generation and prompt comparison still work.
- Run the client build, focused frontend and backend suites, and an end-to-end browser check in the available environment. Report any checks blocked by MongoDB, provider credentials, or infrastructure without claiming they passed.
- **Gate:** Present results and obtain final user approval. No further implementation phase follows without a new approval.
