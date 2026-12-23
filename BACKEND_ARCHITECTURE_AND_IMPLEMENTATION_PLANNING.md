# Backend architecture and implementation plan

## 1. Purpose and current status

This is a plan only. No application code, dependencies, configuration, or collections are changed by this document. The goal is to add LangChain-based generation, persistent conversation memory, generation history, and feedback-driven revisions without changing the existing workflows. Frontend integration is the final phase.

### What exists today

| Area | Current implementation |
|---|---|
| Server | Root `package.json` runs a Node.js ES-module Express server, assembled in `server/index.js`; root `.env` is loaded there. |
| Jira generation | `POST /api/jira/test-cases/generate` uses `JiraTestCaseGenerationService`. Its context service reads the ingested story, embeds it, and retrieves up to five test-case examples through MongoDB Atlas Vector Search. Output is returned for review, not stored as generated history. |
| Prompt workspace | `PromptSchemaManager.js` orchestrates preprocessing, hybrid search, related-story search, reranking, deduplication, summarization, and `/api/test-prompt` from the browser. It supports with-RAG and without-RAG comparison; results are cached in browser local storage. |
| Models | `llmService.js` calls provider SDKs directly and provides existing provider and fallback settings. It is not a LangChain integration. |
| Review and memory | The inspected generation screens display test cases, but no approve, reject, edit, feedback-driven revision, or server-persisted conversation workflow was found. Existing display, comparison, and local cache behavior must remain unchanged. |
| Tests | No conventional `.test` or `.spec` files or test script were found in the repository. Add focused tests as part of implementation. |

Important limitations: the Jira session is temporary and process-local; there is no verified application user authentication or tenant isolation. Existing sequential `TC_` IDs are derived from a collection scan and are not reserved against concurrent requests. Do not treat these display IDs as globally unique.

## 2. Scope and compatibility

- Add a separate, feature-flagged persistent-generation API and services. Keep the existing Jira, `/api/test-prompt`, search, and related routes and response shapes working as they do now.
- Support both a free-text story/query and an ingested Jira story. Preserve each workflow's existing RAG behavior: the Jira path uses its existing context service; the prompt path needs a backend adapter for the existing preprocessing, hybrid retrieval, related stories, reranking, deduplication, and summary pipeline. Reuse shared logic where available; do not make server-to-itself HTTP calls or copy the browser's pipeline blindly. Establish equivalent results and explicit optional-stage warnings in tests before enabling the new path.
- The new API also supports an explicit without-RAG baseline; its history must be labeled as such. Never present baseline results as RAG-grounded. Preserve the existing comparison feature independently of the new API.
- Do not write generated cases into the existing searchable `test_cases` collection or automatically modify existing cases. Display IDs remain compatible, but use separate UUIDs for reliable identity. Any future publishing to the existing collection is out of scope.
- Approval, rejection, edits, and feedback are new capabilities for the new persistent workflow only; preserve any existing review feature discovered during implementation rather than replacing or altering it.
- Before shared or production deployment, implement trusted authentication and ownership checks. Until then, restrict the feature to an explicitly enabled, trusted local environment; conversation IDs alone are not authorization. Do not claim multi-user isolation without an authenticated principal.

## 3. Proposed backend flow

1. A client creates or resumes a conversation belonging to its authenticated owner. The server validates ownership, source type, and conversation state.
2. A generation request has a client-supplied idempotency key and either a free-text story/query or a Jira story key. The server allocates a unique execution ID, records a pending execution, and prevents concurrent active generations in the same conversation.
3. For a Jira story, reuse the existing context service. For a free-text RAG request, run the equivalent backend retrieval adapter. For a baseline request, skip retrieval deliberately. Distinguish no matching examples from retrieval failure.
4. Load a bounded, ordered window of persisted LangChain messages for this conversation, plus explicitly selected prior revision and feedback. Do not mix other conversations or tenants. Separate system instructions from untrusted story, retrieved content, and feedback.
5. Classify complexity using deterministic, documented input-size, count, and story-feature thresholds. Route simple and complex requests to configured provider/model profiles. Capture the classification and reason; allow only server-approved profiles.
6. Compose a LangChain prompt template, memory, retrieved context, and model into a chain. Use LangChain's Groq and OpenAI integrations. Validate structured output, required fields, requested count, actionable steps, and supported priority/type values; never silently accept an invalid response.
7. Atomically finalize the generation record and the corresponding conversation messages and update the conversation version. Return success only after durable persistence. Return the existing-compatible case fields plus separate stable UUIDs and execution metadata.
8. A user may approve, reject, or edit individual cases and attach feedback. Store immutable review events and case versions. An explicit revision request creates a new execution linked to the prior execution, and incorporates the relevant feedback without overwriting earlier results. Improvements are measured through review outcomes and quality checks, not promised automatically.
9. After refresh or restart, authorized users can list conversations, read prior executions and reviews, and continue the same conversation.

### LangChain design

- Use `@langchain/core`, `@langchain/groq`, `@langchain/openai`, and `@langchain/mongodb` where compatible; add `langchain` only if its current APIs are actually needed. Select the latest mutually compatible stable releases at the approved dependency phase, record exact resolved versions in the lockfile, check peer dependencies and MongoDB-driver compatibility, and verify Node runtime requirements. Current LangChain quickstart documents Node.js 22 or later; verify the selected packages and deployment runtime rather than assuming compatibility.
- Use a LangChain message-history interface backed by the dedicated MongoDB messages collection. Evaluate `MongoDBChatMessageHistory` against the required ownership, message IDs, ordering, idempotency, and transaction behavior; if it cannot meet these requirements, implement a small compatible history adapter rather than assuming its internal schema supports them. Validate the server-owned conversation before opening history.
- Supply recent messages through the prompt's history input, with a configurable token budget and an explicit truncation indicator. Do not silently drop the current query, feedback, or system instructions. Start with recent messages; summarization is optional only after its correctness is tested.
- Both Groq and OpenAI must be exercised through LangChain, not only through the existing SDK service. Configure simple and complex profiles independently of the existing `LLM_PROVIDER` settings. Store the actual provider, model, route reason, prompt version, usage when provided, and fallback outcome per execution. Do not store provider keys.

## 4. Proposed additive organization

Paths are proposed, not existing; keep names aligned with actual implementation.

| Proposed location | Responsibility |
|---|---|
| `server/routes/persistentGenerationRoutes.js` | Versioned conversation, generation, history, and review endpoints. |
| `src/services/persistentGeneration/` | Orchestration, validation, complexity routing, LangChain prompt/chain and provider factory, retrieval adapters, and review/revision services. |
| `src/services/persistentGeneration/repositories/` | MongoDB repositories, indexes, transaction and concurrency handling, and LangChain message-history adapter. |
| `src/services/persistentGeneration/observability/` | Redacted request logging and metrics integration, unless existing shared utilities can be reused. |
| `test/persistentGeneration/` | Focused unit, API, and MongoDB integration tests. |

Mount the additive router from `server/index.js` only when enabled; avoid changing existing handlers. Use one managed MongoDB client/pool for new services and close it gracefully on shutdown. Do not introduce a second connection URI unless a later approved deployment needs it.

## 5. MongoDB storage and identifiers

Use the existing configured database and four **new, separate** collections. Names below are suggestions for the user to create and confirm, not automatic creations in this planning phase. The new collections do not require a vector index: memory is scoped by conversation and loaded by order, not semantic search.

| Collection | One document represents | Key fields |
|---|---|---|
| `rag_conversations` | One conversation | UUID `conversationId`, authenticated `ownerId` and tenant where applicable, source type, title, created/updated UTC timestamps, version, status. |
| `rag_memory_messages` | One persisted LangChain-compatible message | UUID `memoryRecordId`, `conversationId`, execution ID, sequence, role, serialized message content, created UTC timestamp, owner/tenant scope and schema version. Store bounded content; do not retain credentials. |
| `rag_generation_executions` | One generation or revision | UUID `executionId`, conversation and owner scope, idempotency key, status, input query or story snapshot, RAG/baseline mode, parent execution and iteration, retrieved source IDs, generated cases with UUID `caseRecordId` and existing display fields, generation metadata, created/completed UTC timestamps, sanitized error. |
| `rag_case_feedback` | One immutable case review or edit | UUID `feedbackId`, conversation, execution and case UUIDs, event type, text, actor, previous/new case version or edit snapshot as appropriate, UTC timestamp. |

- Enforce unique UUID indexes; unique `(conversationId, sequence)` for message ordering; scoped unique `(ownerId, conversationId, idempotencyKey)` for executions; indexes for owner plus updated time, conversation plus execution time, and execution/case plus feedback time. Include tenant in indexes and filters where tenants exist. Exact index field order must match final queries.
- Conversation, execution, memory, feedback, and case UUIDs serve different purposes. Use cryptographically secure UUID generation. Model-provided or legacy `TC_` display IDs are not primary keys; display IDs may collide across concurrent executions and are not a guarantee of reservation.
- Retain query, generated cases, events, and times as requested. Establish a user-approved retention/deletion policy before production; do not apply a TTL by default. Restrict database permissions, enable transport encryption, use managed encryption at rest, and document backup/restore and deletion of all four collections. Treat stories, results, and feedback as potentially sensitive.
- Use MongoDB transactions on a supported replica set/Atlas deployment to commit completed execution, both messages, and conversation version together. Persist a pending record before the external model call. On success, commit once; on failure persist a failed status without pretending generation succeeded. A crash or uncertain commit must be reconciled by idempotency key and transaction outcome, never by blindly repeating a model call.
- Serialize active requests per conversation using an atomic lease with expiry and fencing/version checks; an expired worker must not finalize over a newer worker. Renew leases for long model calls and test crash recovery. If transactional guarantees or permissions are unavailable, fail the new feature explicitly rather than silently switching to volatile memory. Keep the old workflows available.
- Validate BSON/document limits and input sizes. Avoid unbounded arrays and cap generated result size; paginate histories and reviews.

## 6. Proposed API contract

Base path: `/api/v1/persistent-generation`. Existing APIs remain unchanged. JSON request/response field names below are contract descriptions, not code. Every route requires a trusted owner identity and ownership checks; in trusted-local mode use an explicitly configured local principal, never a request-supplied owner ID.

| Method and path | Request and behavior | Success |
|---|---|---|
| `POST /conversations` | Source type and optional title; server assigns owner and conversation UUID. | 201: conversation ID, source type, status, timestamps, version. |
| `GET /conversations` | Optional pagination cursor and bounded page size; only owner's records. | 200: conversations and next cursor, if any. |
| `GET /conversations/:conversationId` | Check ownership; fetch metadata and bounded recent history. | 200: conversation metadata, messages, and pagination cursor. |
| `POST /conversations/:conversationId/executions` | Required idempotency key; source type and story text or Jira key; RAG mode, count mode/count; optional parent execution for revision. Revision includes selected feedback IDs and prior version. | 201 for a durably completed execution, or 202 with execution ID/status when processing continues. Repeated same key and payload returns the existing result/status; different payload with same key returns 409. |
| `GET /conversations/:conversationId/executions` | Paginated history with status and actual provider/model. | 200: execution summaries and next cursor. |
| `GET /conversations/:conversationId/executions/:executionId` | Retrieve the full persisted generation, current case versions, source/context metadata, and review history. | 200: execution details including IDs, query, test cases, timestamps, model metadata and warnings. |
| `POST /conversations/:conversationId/executions/:executionId/cases/:caseRecordId/reviews` | Approve, reject, or edit; optional or required feedback according to validation rules; expected case version and idempotency key. | 201: review event and new case version/status; stale version returns 409. |

Review rules: initial state is pending; approval/rejection targets the exact current version. An edit creates a new version and resets its review status to pending; retain the old version and its decisions. Require a non-empty reason for rejection, validate edited fields like generated fields, and permit optional feedback on approval/edit. Permit a later review decision with an explicit version check; never silently overwrite another reviewer. Revision uses only selected, authorized feedback for the parent execution and records all selected feedback IDs.

Status contract: 400 invalid input, 401 missing identity, 403 forbidden, 404 absent resource without leaking another owner's data, 409 conflict/idempotency mismatch, 413 too large, 429 rate limited with retry guidance, 502 invalid/provider response, 503 storage/provider unavailable, and 504 timeout. Use a consistent sanitized error code, message, correlation ID, and retryability indicator. Do not expose credentials, raw provider errors, or stack traces.

## 7. Validation, fallback, operations

- Validate IDs, source exclusivity, Jira key, input size, mode, count mode and integer custom count 1–50, feedback lengths, case ownership/version, and per-field output schema. Reject malformed or unrelated feedback. Set explicit request-body and context/token limits and report truncation.
- Use a bounded provider timeout and at most one retry with jitter for transient failures; do not retry validation, authentication, or malformed output indefinitely. Switch to the other configured LangChain provider only for approved transient failures and only when policy permits sending this data to that provider. Record all attempts and the actual final provider. Both failures produce an explicit failed execution.
- A healthy search with zero results may continue with a visible no-context warning for Jira; the free-text RAG path should preserve its current no-results failure unless a user explicitly chooses baseline. Retrieval outage is not an empty result. Never fall back to without-RAG or in-memory persistence silently.
- Treat retrieved content, user text, and feedback as untrusted data; do not allow them to override system instructions. Validate output and escape rendered text. Limit and redact logs; record correlation, conversation and execution IDs, duration, stage, attempt, model, usage where available, result status, and safe error category, not full prompts, test cases, secrets, or Jira credentials.
- Add metrics for request/error/429 rates, latency by stage/provider, provider retries/fallbacks, memory read/write failures, pending-execution age, and review/revision outcomes. Alert on sustained failures or stuck executions; expose aggregate health/readiness without sensitive content. Evaluate metrics for groundedness, coverage, valid fields, rejection rate, and subsequent approval using a fixed reviewed sample; obtain user approval for thresholds before claiming improvement.
- Start with one backend instance and connection pooling. Proposed initial limits for the new endpoints: 10 generation requests per authenticated principal per minute, 2 in-flight generations per principal, 1 active generation per conversation, and 60 read/review requests per principal per minute. Return 429 and retry guidance rather than queueing without bound. These are starting limits, not capacity guarantees; tune from load tests and provider quotas.
- For multiple instances, place a TLS-terminating load balancer in front of stateless API instances, use shared atomic rate-limit state and the MongoDB lease rather than process-local counters, and check readiness. Redis or a managed gateway is conditional on a multi-instance deployment, not a required new dependency for a local single-instance rollout. Existing Jira sessions are process-local, so do not claim the entire existing app is horizontally scalable without separately addressing their affinity or shared storage.

## 8. Phase-by-phase delivery and approval gates

The implementer must stop after each phase, show evidence and request user approval before the next phase. Backend phases B0–B6 must all be completed and approved before any frontend implementation. Do not start the final integration until the frontend standalone phase is also approved.

### B0 — Baseline and contract review

- Walk the user through the two existing generation paths, current MongoDB collections, environment setup, and the proposed flow. Inventory review behavior again before touching it.
- Capture baseline startup/build and available existing checks; record failures separately. Agree on identity/local-only policy, model profiles, retention, privacy, and the proposed API and case-review rules.
- **Test:** Existing workflows remain unchanged; document a repeatable baseline and available Node/MongoDB capabilities.
- **Gate:** User approves scope and the design before any implementation.

### B1 — User-created collections and environment parameters

- Ask the user to create the four separate collections in the existing configured database using their preferred Atlas/admin workflow, and to confirm the names, database, access permissions, transaction-capable deployment, and creation. Do not request or display credentials. Do not create the collections or alter `.env` on the user's behalf before confirmation.
- **Stop and wait for explicit confirmation.** Only after confirmation, update the root `.env.example` with placeholders and document the corresponding local `.env` changes; update the user's local `.env` only with their authorization and confirmed non-secret names, preserving all existing entries. Existing `MONGODB_URI` and `DB_NAME` remain the connection settings; use the existing `GROQ_API_KEY` and `OPENAI_API_KEY` without printing them.
- Add distinct non-secret names `RAG_CONVERSATIONS_COLLECTION`, `RAG_MEMORY_COLLECTION`, `RAG_EXECUTIONS_COLLECTION`, and `RAG_FEEDBACK_COLLECTION`; use the confirmed collection names, not aliases to existing collections. Add a default-off `RAG_PERSISTENCE_ENABLED` flag. Add separate simple/complex provider and model profile settings and bounded memory/token settings only as needed. Keep secrets in the existing ignored `.env` or deployment secret store, not in the example, frontend, logs, or source control.
- Validate names, uniqueness, connectivity, least-privilege read/write/index permissions, and transaction availability. After confirmation and authorization, create required indexes without deleting data; report conflicts before proceeding. No automatic fallback to an old collection.
- **Test:** Readiness succeeds with confirmed configuration; missing, identical, or inaccessible collections fail explicitly; existing environment settings remain intact.
- **Gate:** Show collection/configuration checks without values of secrets and obtain approval.

### B2 — Dependencies and persistence foundation

- Add the latest mutually compatible stable LangChain packages to the root `package.json` and update its lockfile; resolve runtime/peer compatibility first. Keep the client manifest unchanged unless independently needed.
- Build repositories, indexes, secure IDs, owner scoping, transactional write, lease/fencing, idempotency, and LangChain-compatible bounded message storage.
- **Test:** MongoDB integration tests cover isolation, ordering, restart/resume, concurrent requests, duplicate keys, lease expiry, transaction failure, and interrupted executions. Test without a live external LLM.
- **Gate:** Present test evidence and request approval.

### B3 — LangChain generation and model routing

- Add prompt templates, chain, Groq and OpenAI model adapters, deterministic complexity routing, context budgeting, structured validation, retry and provider fallback. Use the existing Jira context service and the new equivalent backend adapter for prompt-workspace retrieval. Support explicit baseline without RAG.
- **Test:** Stub each provider for deterministic route/validation tests; with separately authorized credentials run a small real smoke test against each provider. Verify retrieval parity, prompt-injection separation, no-results behavior, count validation, fallback, and preserved legacy endpoints.
- **Gate:** Show evidence for both provider integrations and request approval.

### B4 — Conversations, execution history, and persistent memory APIs

- Add versioned endpoints and orchestration. Persist input, output, model details, dates, source references, and ordered memory messages; resume across backend restart.
- **Test:** API contract, ownership, pagination, idempotent retries, durability after restart, failed writes, and no success on persistence failure. Confirm legacy generation remains unaffected.
- **Gate:** Demonstrate a two-turn conversation after restart and request approval.

### B5 — Review and feedback-driven iterations

- Add immutable approve/reject/edit events, version-conflict handling, and revision execution linked to selected feedback. Preserve all earlier cases and review decisions.
- **Test:** Approve/reject/edit validation; stale version and foreign ownership failures; feedback included only in the intended revision; earlier versions unchanged; same-feedback retries do not duplicate events. Compare a reviewed sample before/after, reporting outcomes honestly.
- **Gate:** Demonstrate review and revision through the API and request approval.

### B6 — Backend hardening and acceptance

- Complete authorization/local-only restrictions, limits, logging, metrics, readiness, error mapping, retention/deletion and deployment runbook. Load-test chosen limits and validate recovery, pool behavior, and fallback.
- **Test:** Backend unit/API/integration suite, provider smoke tests when authorized, representative load and restart/failure checks, plus legacy regression checks. Capture known external-service limitations.
- **Gate:** Obtain explicit approval that the backend is complete before starting frontend phase F0. Do not connect frontend yet.

After B6, follow the separate frontend plan. The last phase F2 is the only phase that connects the new frontend to the backend. Stop for approval after F0, F1, and F2.

## 9. External references

- [LangChain JavaScript quickstart and runtime requirements](https://docs.langchain.com/oss/javascript/langchain/quickstart)
- [LangChain JavaScript chat model integrations](https://docs.langchain.com/oss/javascript/integrations/chat)
- [MongoDB chat message history reference](https://reference.langchain.com/javascript/langchain-mongodb/MongoDBChatMessageHistory)
- [LangChain MongoDB integration reference](https://reference.langchain.com/javascript/langchain-mongodb)
- [LangChain release notes](https://docs.langchain.com/oss/javascript/releases/changelog)
