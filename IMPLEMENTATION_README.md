# Jira Ingestion and Persistent Test Case Generation

This guide explains Jira ingestion, the existing test-case generator, and the optional
LangChain-powered persistent-generation workspace.

## 1. Purpose

The Jira integration lets a user:

1. Connect to a Jira Cloud site using an account email and API token.
2. Select a Jira project by its key or name.
3. Fetch and review Story issues.
4. Ingest the Stories and their embeddings into MongoDB Atlas.
5. Select one successfully ingested Story and generate test cases grounded in relevant examples from the existing test-case collection.
6. Review generated cases in the established table format.

The original generator returns cases to the UI but does **not** save them to the new
persistent collections. The separate persistent workspace saves its own conversations,
executions, messages, and reviews; it does not automatically import original-screen results
or write generated cases into the existing test-case collection.

## 2. High-Level Architecture

```text
React + MUI client (Vite, port 3000)
        |
        | same-origin /api requests
        v
Vite development proxy
        |
        v
Express API (port 3001)
   |               |                     |
   v               v                     v
Jira services   MongoDB services       LLM service
   |               |                     |
   v               v                     v
Jira Cloud     Atlas collections     Configured provider
```

The UI uses the existing React/MUI application theme. In development, the Vite proxy forwards `/api` requests to the Express API. The client should use relative `/api` URLs rather than calling the API port directly.

### Main responsibilities

| Component | Responsibility |
|---|---|
| `client/src/components/data/ConvertToJson.js` | Jira connection form, project/story selection, ingestion confirmation, test-case generation workspace, and results table. |
| `server/index.js` | Express setup, service construction, and route mounting. |
| `server/routes/jiraRoutes.js` | Jira session, connection test, project, Story fetch, ingestion, and session cleanup endpoints. |
| `src/services/jira/JiraApiClient.js` | Jira REST API calls, pagination, and normalization of Jira issues. |
| `src/services/jira/JiraSessionStore.js` | Temporary encrypted Jira configuration storage and session expiry. |
| `src/services/jira/JiraService.js` | Jira project resolution and application-level Jira operations. |
| `src/services/jira/JiraMongoIngestionService.js` | Embedding generation and upsert of Stories into MongoDB by Jira key. |
| `src/services/jira/JiraTestCaseContextService.js` | Verifies the Story exists in MongoDB and retrieves related existing test cases by vector search. |
| `src/services/jira/JiraTestCaseGenerationService.js` | Prompt construction, LLM invocation, sequential ID assignment, and output normalization/validation. |
| `server/routes/jiraTestCaseRoutes.js` | Test-case generation context endpoint. |
| `server/routes/jiraTestCaseGenerationRoutes.js` | Test-case generation endpoint. |
| `client/src/components/persistentGeneration/PersistentGenerationWorkspace.js` | Conversation, generation, memory, history, and revision interface. |
| `client/src/components/persistentGeneration/CaseReview.js` | Approve, reject, or edit cases and provide feedback. |
| `client/src/services/persistentGenerationApi.js` | Persistent-generation API calls and safe pending-request recovery. |
| `server/routes/persistentGenerationRoutes.js` | Local-only persistent-generation API endpoints. |
| `src/services/persistentGeneration/` | LangChain generation, memory, and MongoDB persistence services. |
| `src/scripts/utilities/embeddingService.js` | Shared text embedding provider configuration and implementation. |
| `src/scripts/utilities/llmService.js` | Shared LLM provider, fallback, and generated-output parsing. |

Services are separated by responsibility: Jira communication, temporary credential storage, MongoDB ingestion/context retrieval, and LLM test-case generation are handled independently.

## 3. End-to-End Flow

### A. Connect and fetch

1. Select **User Stories** in the Convert to JSON view.
2. Enter Jira base URL, account email, API token, a project key or project name, and the maximum story count.
3. The UI creates a temporary server-side Jira session and tests the Jira connection.
4. The API resolves an entered project name to its Jira project key. The key is used in Jira JQL; the project name remains available for display.
5. Fetch Stories. The API requests Jira `Story` issues, follows Jira pagination, and normalizes fields such as summary, description, status, priority, assignee, labels, components, and issue URL.
6. Review the returned Story preview before ingestion.

### B. Ingest Stories

1. Confirm MongoDB ingestion.
2. The ingestion service fetches the configured Jira Stories, creates embeddings in batches, and upserts documents into the configured user-story collection using each Jira issue key.
3. The UI enables test-case generation only when ingestion reports complete success. Partial or failed ingestion is shown explicitly.

### C. Generate test cases

1. Select one Story from the successfully ingested Stories.
2. Choose **AI determine count** or a custom count from 1 through 50.
3. The API verifies that the Story is present in MongoDB, creates a Story embedding, and retrieves up to five relevant existing test cases from the test-case vector index.
4. The generation service sends the Story and retrieved examples to the configured LLM provider.
5. The response is parsed, normalized, and checked for required fields and requested case count. IDs are assigned in `TC_####` format based on IDs currently present in MongoDB.
6. Results are returned to the UI and displayed in the existing format:

   **ID · Title · Module · Priority · Type · Preconditions · Test Steps · Expected Results**

7. The UI displays generation status, errors with retry, provider/model, fallback status, and whether matching MongoDB examples were available.

## 4. Prerequisites

- Node.js 22 or later and npm compatible with the project's installed dependencies.
- Jira Cloud site URL.
- Jira account email and an Atlassian API token with permission to read the target project and its issues.
- MongoDB Atlas connection URI and a database configured for the application.
- A user-stories collection and a test-cases collection.
- An Atlas Vector Search index on `embedding` for test cases. The configured index name must match `VECTOR_INDEX_NAME`.
- A configured embedding provider/API key for Story ingestion and vector search.
- A configured LLM provider/API key for test-case generation.

For best generation context, the test-case collection should contain documents with embeddings and fields such as `id`, `module`, `title`, `description`, `steps`, `expectedResults`, and `preRequisites`.

## 5. Configuration

Copy `.env.example` to `.env` in the repository root and replace each placeholder with values for your environment. Do not commit `.env`, real credentials, API tokens, or MongoDB connection strings.

The committed example intentionally contains placeholders only. A deployment should provision all values from its own secret store.

### MongoDB

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | MongoDB Atlas connection string. |
| `DB_NAME` | Database name. |
| `COLLECTION_NAME` | Existing test-case collection. |
| `VECTOR_INDEX_NAME` | Atlas Vector Search index used to retrieve related test cases. |
| `USER_STORIES_COLLECTION_NAME` | Destination collection for Jira Stories. |
| `USER_STORIES_VECTOR_INDEX_NAME` | User-story vector index used by other story-search functionality. |

### Persistent-generation preparation

The optional persistent-generation feature is available but disabled by default.
Its four collection settings are listed in `.env.example`. The collections must be created
and confirmed by the operator before setup; existing story and test-case collections remain
separate. The new API is available only when explicitly enabled.

Run `node src/scripts/utilities/check-persistent-generation.js --expected-database=<DB_NAME>`
to check the configured collections, transaction write access and required indexes. The write
probe is aborted. Add `--create-indexes` only after authorizing index creation; existing
conflicting indexes are reported rather than removed. The expected database must match
`DB_NAME`. The check does not enable the feature.

The persistence foundation uses a MongoDB-backed LangChain message-history adapter and
stores each message separately. Its writes are committed together with execution records
in a transaction. The new LangChain provider packages require Node.js 22 or later. A
separate generation service now supports Groq and OpenAI profiles, model routing, an
explicit baseline, and RAG context preparation. The existing APIs remain unchanged, and
the feature remains disabled by default. Its free-text retrieval stages are implemented separately
from the legacy routes. Fixture tests cover their behavior, and one synthetic-query live
check matched the legacy initial hybrid candidate ordering. Reranking and summaries use
LangChain model profiles and can differ from the legacy provider's results.

The context budget uses a conservative UTF-8 byte estimate rather than an exact
provider-specific token count. Context and history trimming are reported in generation
metadata. Baseline mode does not retrieve new RAG context; use a
fresh conversation for a fair comparison because prior conversation messages may contain
earlier RAG results. Cross-provider fallback is controlled separately by
`RAG_LLM_FALLBACK_ENABLED`.

The versioned API uses `/api/v1/persistent-generation`: create and list conversations at
`/conversations`, read a conversation and paginated messages at
`/conversations/:conversationId`, and create or list executions at
`/conversations/:conversationId/executions`. Read one execution by appending its ID.
Generation requests require an `Idempotency-Key` header. Reuse that key with the same
request to retrieve its result or pending state; use a different key for a new generation.
For an uncertain commit, check the returned execution ID and retry only with the same key.
List endpoints accept `limit` (1–100) and `cursor`; pass the returned `nextCursor` for the
next page. Conversation messages are returned chronologically within each page, newest page first.

Review a case by posting to
`/conversations/:conversationId/executions/:executionId/cases/:caseRecordId/reviews`
with an `Idempotency-Key`. Supply an `action` (`approve`, `reject`, or `edit`),
`expectedCaseVersion`, and `expectedReviewVersion`; a rejection requires nonempty
`feedback`. An edit requires a complete `editedCase` with the same editable fields as
the generated case, except that `testSteps` must be an array of 5–8 strings. The
case version starts at 1 and increases on edit; the review version starts at 0 and
increases on every decision. Edits reset the review status to pending. Execution details
include original results, `currentCases`, and a paginated review history.

To revise, post to the executions endpoint with the original story and add
`parentExecutionId`, the selected `feedbackIds`, and `expectedVersions` containing
each selected case's `caseRecordId`, `caseVersion`, and `reviewVersion`. Only feedback
from the parent execution and its current case versions is accepted. A revision creates
a separate execution; original cases and earlier review events are retained. The model
receives the selected case snapshots and feedback, but improvement is not guaranteed.

To try the API, the operator must set a nonempty `RAG_LOCAL_PRINCIPAL` in the local `.env`
and explicitly enable `RAG_PERSISTENCE_ENABLED` after confirming the database settings.
Restart the backend only when it is safe to do so. The principal is server-controlled and
all local users share it; changing it makes previous records inaccessible under the new
principal. Loopback, Host and Origin checks restrict access to trusted local use but do not
provide user authentication or tenant isolation. Do not expose this feature on shared or
public networks. The separately enabled frontend workspace connects to this API.

### Persistent-generation operations

The local API exposes `GET /health`, `GET /readiness`, and `GET /metrics` under the
persistent-generation base path. Health is process liveness only; it does not check the
database or model providers. Readiness checks the configured collections, indexes and
transaction write access using an aborted probe; it does not verify provider credentials.
Metrics include request/response counts, 429s, review and revision counts, memory and
generation stage durations/failures, provider attempts, retry/fallback counts, token usage
when reported, and pending execution count/oldest age/expired leases. Pending age uses
the application clock; expired leases use MongoDB server time. Metrics require database
access and are per-process counters that reset on restart. Compute rates from successive
samples; the metrics request itself appears in the next sample.

The single-process limits are 10 generation arrivals per minute, 2 in-flight generations,
one active execution per conversation, and 60 other requests per minute. Invalid and
concurrency-rejected requests consume their arrival allowance; liveness checks are exempt.
Limits return 429 with `Retry-After`; an active conversation can also return 409. These
are starting limits, not capacity guarantees. The limiter resets after restart and is not
shared across instances. Do not deploy multiple instances until an approved shared atomic
limiter, authentication/authorization, TLS termination, and load tests are in place.
Existing process-local Jira sessions also require affinity or separate redesign.

Logs are structured request/stage records with correlation IDs and, where available,
conversation/execution IDs, model, attempt outcome and duration. They do not intentionally
include story, test case, feedback or provider credentials. Protect log access. For
monitoring, collect `/readiness` and `/metrics` into an operator-managed monitoring
system and configure alerts for sustained 503/5xx, increasing memory failures, provider
timeouts, and expired leases. No alerting service or alert thresholds are installed by
this application. Tune alert thresholds and rate limits from observed workload; do not
infer quality improvement from counters without an agreed reviewed sample.

#### Deployment, recovery and retention

1. Use one trusted local backend instance with Node.js 22 or later. Keep `.env` and
   credentials outside source control. Confirm the four separate collections and run the
   readiness CLI before enabling the flag. Start the server only after confirming its
   configured port is free: the existing server attempts to reclaim an occupied port.
2. Verify local health and readiness. Readiness failure returns 503; check configuration,
   connectivity, collection/index permissions and transaction support before retrying.
   The existing routes are independent of persistent-storage availability.
3. If a generation returns `COMMIT_UNCERTAIN`, query its execution and retry only with
   the original idempotency key and payload. A pending execution whose lease has expired
   is reconciled on the same-key retry or a subsequent execution in that conversation;
   never blindly repeat a model request. Record the correlation ID for diagnosis.
4. Configure MongoDB transport encryption, least-privilege access and backups appropriate
   to the deployment. Back up the database consistently across all four collections;
   rehearse restore into an isolated database and verify conversations, ordered messages,
   executions, feedback and required indexes before any cutover.
5. Retain all records until a deletion policy is explicitly approved. No TTL, automatic
   deletion or deletion API is enabled. After approval, design and test scoped deletion of
   conversations, messages, executions and feedback together, including backup retention
   and audit requirements, before using it on real data.

### Persistent-generation mock workspace

The optional frontend preview is disabled by default. To enable it, set
`VITE_PERSISTENT_WORKSPACE_MOCK=true` in `client/.env.local` and restart the Vite
frontend when safe. Open **AI Processing → Persistent Generation (Mock)**.
The preview uses synthetic cases and an in-memory mock service; it makes no persistent
generation API, MongoDB, Jira or model requests. Its mock conversations survive moving
between screens in the same page but are lost on browser refresh. Do not treat them as
saved server history. Use the mock scenario selector to preview fallback and errors.

Run the focused frontend tests with `npm --prefix client test`.

### Persistent-generation frontend integration

For the real workspace, set `VITE_PERSISTENT_WORKSPACE_ENABLED=true` and remove or set
`VITE_PERSISTENT_WORKSPACE_MOCK=false` in `client/.env.local`, then restart the Vite
frontend when safe. The mock flag takes precedence if both flags are true. Enable the
backend separately only after its MongoDB setup and local principal are configured.
Open **AI Processing → Persistent Generation**, or use the new launch buttons in the
existing prompt and ingested-Jira screens. The existing generation paths are unchanged.
Cases generated on those original screens are not saved to the persistent collections or
transferred into the new workspace. Open Persistent Generation and generate there to save
the conversation and execution and make the cases available for review and feedback.

#### Generate, review, and verify storage

1. In **Persistent Generation**, choose **Free-text story** or **Ingested Jira story**,
   then select **New conversation**. Jira stories must first be ingested through the
   existing Jira workflow. A Jira launch button carries the selected story key into the
   workspace.
2. Enter the query or Jira key. Choose **With RAG** or **Without RAG — baseline** and
   a case count, then select **Generate cases**.
3. Under **Executions and reviews**, select an execution if needed. Select **Review case**,
   choose **Approve**, **Reject**, or **Edit**, enter feedback, and select **Save review**.
   Rejection requires a feedback reason; editing updates the case and returns it to pending.
4. To iterate, select current feedback under **Select feedback for a revision** and select
   **Generate revision**. The revision is a separate execution; the previous execution
   remains available. A revision is not guaranteed to improve the cases.
5. Refresh the browser, reopen the workspace, select the conversation in **Conversation
   history**, and select an execution to see saved messages, cases, and reviews.

In MongoDB Atlas, select the configured `DB_NAME` and refresh the relevant collection:

| Default collection | What is saved |
|---|---|
| `rag_conversations` | Conversation identifiers and metadata after creating a conversation. |
| `rag_memory_messages` | Conversation messages after a successful persistent generation. |
| `rag_generation_executions` | Generation requests, results, and execution details. |
| `rag_case_feedback` | Review decisions, edits, and feedback after saving a review. |

Collection names can differ if the corresponding `RAG_*_COLLECTION` settings were changed.
An empty feedback collection is expected until a review is saved. The original generator
does not populate these collections, and deleted records are not automatically restored.

The real workspace calls the relative `/api/v1/persistent-generation` endpoints. It
temporarily keeps the pending request body and idempotency key in this browser tab's
session storage to permit safe retries after refresh or a lost response. This may include
the story, edited case or feedback; use a trusted browser and do not enter secrets.
The recovery entry is removed after a confirmed outcome. It is not conversation history:
saved conversations, messages, executions and reviews come from the backend. Do not
clear the pending entry until its server outcome has been checked. Closing a page or
stopping status checks does not cancel a server execution.

### Embeddings

| Variable | Purpose |
|---|---|
| `EMBEDDING_PROVIDER` | Embedding provider, currently configured through the shared embedding service. |
| `EMBEDDING_MODEL` | Embedding model name. |
| Provider key, such as `OPENAI_API_KEY` or `GEMINI_API_KEY` | Secret key for the configured embedding provider. |

### Language model

| Variable | Purpose |
|---|---|
| `LLM_PROVIDER` | Primary LLM provider. |
| `LLM_MODEL` | Primary model name. |
| Provider key, such as `NVIDIA_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, or `ANTHROPIC_API_KEY` | Secret key for the selected provider. |
| `MAX_GENERATION_TOKENS` | Maximum output token setting used by the shared LLM service. |
| `ENABLE_FALLBACK` and `FALLBACK_LLM_PROVIDER` / `FALLBACK_LLM_MODEL` | Optional fallback configuration. |

### Jira session encryption

| Variable | Purpose |
|---|---|
| `JIRA_SESSION_ENCRYPTION_KEY` | Optional secret used to derive the AES-256-GCM encryption key for in-memory Jira session credentials. Configure a long, random value in the server environment. |

Generate a key locally with:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Jira configurations are stored encrypted in server memory and expire after 30 minutes. They are not persisted to disk. A process restart clears active sessions. A randomly generated encryption key is used if no configured key is supplied; this also means encrypted sessions cannot be restored after a restart.

## 6. Install and Run

From the repository root:

```sh
npm install
npm run dev
```

The root `dev` script starts the Express API and Vite client. The Vite client runs on port `3000`; the API defaults to port `3001`.
If the backend is already running and only the frontend needs restarting to pick up
`client/.env.local`, stop the frontend when safe and run `npm run client` from the root.
Do not start a second backend: the existing server attempts to reclaim an occupied port.

Open:

```text
http://localhost:3000
```

To create a production client bundle:

```sh
npm run build
```

The build may report a bundle-size advisory; this is separate from build success.

## 7. Jira API Endpoints

All routes are mounted under `/api`.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/jira/sessions` | Validate Jira configuration and create an encrypted temporary session. |
| `POST` | `/api/jira/sessions/:sessionId/test` | Test authentication and resolve the selected project. |
| `GET` | `/api/jira/sessions/:sessionId/projects` | Return projects accessible to the Jira account. |
| `POST` | `/api/jira/sessions/:sessionId/stories` | Fetch and normalize Jira Story issues for the configured project. |
| `POST` | `/api/jira/sessions/:sessionId/ingest` | Generate embeddings and upsert Stories into MongoDB. |
| `DELETE` | `/api/jira/sessions/:sessionId` | Remove the temporary Jira session. |
| `POST` | `/api/jira/test-cases/context` | Validate the ingested Story and retrieve related test-case context. |
| `POST` | `/api/jira/test-cases/generate` | Generate test cases for one ingested Jira Story. |

### Test-case generation request

```json
{
  "storyKey": "PROJ-123",
  "countMode": "custom",
  "count": 6
}
```

For automatic count selection, send `"countMode": "auto"` and omit `count`.

The response contains `sourceStory`, `response.newTestCases`, `context`, `generation`, and `timestamp`. Each test case uses fields including `testCaseId`, `module`, `testCaseTitle`, `testCaseDescription`, `preconditions`, `testSteps`, `expectedResults`, `priority`, and `testType`.

## 8. Operational and Security Notes

- Keep Jira API tokens on the server side after session creation; do not log or persist them.
- Use HTTPS and appropriate authentication/authorization when exposing this application beyond a trusted local development environment.
- Restrict the Jira token to the minimum required project permissions.
- Restrict and rotate MongoDB and provider credentials using your deployment's secret-management process.
- Sessions are in-memory and expire after 30 minutes; users must reconnect after a backend restart or session expiry.
- Generated test cases are for review and are not written into the test-case collection.
- Sequential ID assignment reads current IDs before generation; it does not reserve an ID range for concurrent generation requests.

## 9. Troubleshooting

| Symptom | Checks |
|---|---|
| “Backend API is unavailable” or browser `ERR_CONNECTION_REFUSED` | Start the API and UI with `npm run dev`; confirm the API is listening on port `3001` and the client is using `/api` through the Vite proxy. |
| Jira authentication fails | Verify the Jira site URL, account email, API token, and project access. Use an API token rather than an account password. |
| Project not found | Enter the exact project key or accessible Jira project name. Check the projects returned by the projects endpoint. |
| Jira Story fetch fails | Confirm the project contains `Story` issue types and that the token can browse issues. Check the API response for Jira's reported error. |
| MongoDB ingestion fails | Verify `MONGODB_URI`, `DB_NAME`, and `USER_STORIES_COLLECTION_NAME`, plus MongoDB network access and embedding provider configuration. |
| Test-case generation reports no matching context | Confirm the test-case collection is populated, its records have embeddings, and `VECTOR_INDEX_NAME` identifies a valid Atlas Vector Search index on `embedding`. |
| Test-case generation fails | Verify the configured LLM provider key/model and generation token settings. Retry only after correcting the reported provider or context error. |
| Persistent Generation is missing | Set `VITE_PERSISTENT_WORKSPACE_ENABLED=true` and `VITE_PERSISTENT_WORKSPACE_MOCK=false` in `client/.env.local`; restart the frontend and refresh. |
| Persistent collections are empty | Confirm the selected database and collection settings, then generate in **Persistent Generation**, not the original Jira table. Save a review before checking the feedback collection. Refresh Atlas. |
| Persistent workspace reports a backend or storage error | Check that `RAG_PERSISTENCE_ENABLED` is enabled and the backend is running; inspect `GET http://localhost:3001/api/v1/persistent-generation/readiness` and verify the configured database and collection permissions. Readiness does not check provider credentials. |
| Session expired or not found | Revalidate Jira configuration to create a new temporary session. |

