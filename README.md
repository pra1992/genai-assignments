# RAG Test Case Generator

A React and Express application for ingesting Jira user stories, retrieving relevant
MongoDB examples, and generating test cases. An optional, separate LangChain workspace
adds conversation memory, generation history, case reviews, and feedback-based revisions.

For detailed configuration, API contracts, operations, and troubleshooting, see the
[implementation guide](IMPLEMENTATION_README.md).

## Architecture

```text
React + MUI frontend (Vite :3000)
  |  Jira ingestion and original generation screens
  |  Optional Persistent Generation workspace
  v  /api through the Vite development proxy
Express backend (:3001)
  |-- Jira routes and services --> Jira Cloud
  |                           --> MongoDB user stories and embeddings
  |-- Original generation     --> MongoDB examples + configured LLM
  `-- Persistent generation   --> Conversation and generation services
                                  |-- MongoDB retrieval and stored history
                                  `-- LangChain prompts and Groq / OpenAI
```

### Frontend

- The existing **Convert to JSON** screen supports Jira connection, story ingestion,
  story selection, and the original generation table.
- **AI Processing → Persistent Generation** is a separately enabled workspace for
  creating or reopening conversations, generating cases, reviewing cases, and revising
  them using feedback. The Jira and prompt screens provide launch points to it.
- The workspace calls relative `/api/v1/persistent-generation` endpoints. It temporarily
  keeps pending request details and an idempotency key in the browser tab's session
  storage for safe recovery. This can include story or feedback text; use a trusted
  browser and do not enter secrets.
- A separately enabled mock mode uses in-memory demo data, not MongoDB or model providers.

**Important:** The original generator and the persistent workspace are separate flows.
Cases generated on the original screen are not automatically transferred or stored in
the persistent collections. Generate again in the persistent workspace to review and
save them there. Neither flow automatically inserts generated cases into the existing
test-case collection.

### Backend

The Express server mounts the existing Jira and generation routes alongside the optional
versioned persistent-generation API. Jira services fetch stories, generate embeddings,
and upsert them into MongoDB. Retrieval services obtain existing examples; the
persistent-generation services coordinate context retrieval, model calls, history,
execution state, and reviews.

The persistent API currently supports **trusted local use only**. All local users share
the configured server-side principal; this is not individual authentication or tenant
isolation. Do not expose it on a shared or public network.

### LangChain and generation flow

1. A user creates or selects a conversation, provides a free-text query or ingested Jira
   key, and chooses RAG or baseline mode.
2. The backend creates an execution and loads a bounded window of prior messages. For RAG,
   it retrieves relevant context from MongoDB. Free-text retrieval includes hybrid
   search and subsequent context processing; Jira retrieval uses the ingested story and
   related test-case context. Baseline mode does not retrieve new RAG examples.
3. LangChain `ChatPromptTemplate` and message placeholders combine instructions, history,
   source material, and any selected review feedback. The template is chained to
   `ChatGroq` or `ChatOpenAI`.
4. Simple and complex model profiles are selected using rules for story length, requested
   count, listed criteria, and whether feedback is present. Providers and models are
   configurable; cross-provider fallback is separately opt-in.
5. The backend validates the generated case structure and saves the completed execution
   and conversation messages. A user can approve, reject, or edit a case and use current
   feedback to create a separate revision. A revision is not guaranteed to improve quality.

The input and history are bounded for the configured context budget; metadata reports
truncation. Baseline runs can still use earlier conversation history, so use a new
conversation for a fair baseline comparison. Model providers receive the selected story,
context, history, and feedback needed for generation; use appropriate data and credentials.

### MongoDB memory and history

The persistent feature uses four configurable collections, separate from the existing
stories and test cases:

| Default collection | Contents |
|---|---|
| `rag_conversations` | Conversation identifiers, source, and metadata. |
| `rag_memory_messages` | Individual human and AI messages, with memory record identifiers. |
| `rag_generation_executions` | Execution identifiers, requests, results, status, and generation metadata. |
| `rag_case_feedback` | Review decisions, feedback, edits, and version information. |

`ConversationService` reads the repository's bounded memory window and supplies LangChain
messages to generation. A LangChain-compatible `MongoMessageHistory` adapter is also
provided for reading that window. Successful execution results and their messages are
committed together in a MongoDB transaction; message writes are not made through the
adapter independently. Reviews use case and review versions to detect stale updates.
Generation and review requests use idempotency keys to support safe retries.

No automatic retention or deletion policy is implemented. Coordinate backups across all
four collections, and do not delete records without an approved policy.

## Project layout

| Path | Purpose |
|---|---|
| `client/src/` | React frontend, existing screens, and persistent workspace. |
| `client/src/services/` | Frontend API and mock adapters. |
| `server/index.js` | Express setup and service wiring. |
| `server/routes/` | Jira and persistent-generation API routes. |
| `src/services/jira/` | Jira access, ingestion, and original Jira generation services. |
| `src/services/persistentGeneration/` | Retrieval, LangChain generation, conversations, operations, and MongoDB repositories. |
| `src/scripts/` | Search, embeddings, shared utilities, and setup checks. |
| `.env.example` | Example backend settings; no real credentials. |

## Local setup

1. Install Node.js 22 or later, npm, and dependencies with `npm install` from the
   repository root.
2. Copy `.env.example` to `.env` and configure MongoDB, the existing search indexes,
   embedding provider, and required provider credentials. Keep secrets out of Git.
3. For persistent generation, create and confirm the four collections and required
   indexes, configure their `RAG_*_COLLECTION` settings and `RAG_LOCAL_PRINCIPAL`,
   then set `RAG_PERSISTENCE_ENABLED=true`. MongoDB must support transactions. Configure
   Groq and OpenAI model profiles and credentials as needed.
4. In `client/.env.local`, set `VITE_PERSISTENT_WORKSPACE_ENABLED=true` and
   `VITE_PERSISTENT_WORKSPACE_MOCK=false`. The mock flag takes precedence if both are true.
   Restart the frontend when safe after changing these values.
5. Start the application with `npm run dev`, then open `http://localhost:3000`. If the
   backend is already running, start only the frontend with `npm run client`.

Before starting the backend, check that its configured port is available: the existing
server attempts to reclaim an occupied port. See the [implementation guide](IMPLEMENTATION_README.md)
for the collection readiness check, index setup, model settings, and safe retry procedure.

## Using persistent generation

1. Open **Persistent Generation**, choose free text or an ingested Jira story, and select
   **New conversation**.
2. Enter the query or Jira key, choose the generation mode and count, and select
   **Generate cases**.
3. Under **Executions and reviews**, select **Review case**. Approve, reject, or edit
   and save the review; rejection requires a reason.
4. Select current feedback and choose **Generate revision** to create a new execution.
5. Refresh, reopen the conversation and execution, and check its saved history. Refresh
   the corresponding collections in MongoDB Atlas to inspect the records.

## APIs and operations

The persistent API is mounted at `/api/v1/persistent-generation` when enabled:

| Endpoint | Purpose |
|---|---|
| `GET /health`, `GET /readiness`, `GET /metrics` | Local liveness, storage readiness, and process-local metrics. |
| `POST /conversations`, `GET /conversations` | Create or list conversations. |
| `GET /conversations/:conversationId` | Read a conversation and paginated messages. |
| `POST`, `GET /conversations/:conversationId/executions` | Generate or list executions. |
| `GET /conversations/:conversationId/executions/:executionId` | Read an execution and reviews. |
| `POST /conversations/:conversationId/executions/:executionId/cases/:caseRecordId/reviews` | Save an approve, reject, or edit decision. |

Generation and review POSTs require an `Idempotency-Key`. On an uncertain outcome,
check execution status and retry with the **same key and payload**, rather than starting
a duplicate operation. See the [implementation guide](IMPLEMENTATION_README.md) for
request details, pagination, status codes, and recovery.

Health does not verify storage or model credentials; readiness checks storage but not
provider credentials. Limits and metrics are per process, not shared between instances.
Structured logs include correlation IDs and execution information; no alerting service
is installed.

## Tests and build

- Frontend tests: `npm --prefix client test`
- Frontend production build: `npm run build`

Live provider and Jira/RAG checks require configured external services and suitable
synthetic data. Passing unit tests or a build does not establish production capacity.

## Future work

These are proposed improvements, not features currently delivered:

- Add individual authentication, authorization, tenant isolation, and TLS before any
  shared or public deployment.
- Introduce a shared, atomic rate limiter and address process-local Jira sessions before
  scaling to multiple instances; perform representative load and recovery testing.
- Add centralized monitoring, alerting, dashboards, and an agreed operational response.
- Define and implement an approved retention, deletion, backup, and restore policy across
  all persistent collections.
- Expand live end-to-end testing for ingested Jira stories, RAG retrieval, provider
  failures, and interrupted operations using safe synthetic data.
- Establish reviewed test-case quality measures and evaluate revisions over time; feedback
  does not itself guarantee better model output.
