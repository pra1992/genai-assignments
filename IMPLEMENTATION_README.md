# Jira User Story Ingestion and Test Case Generation

This guide explains the Jira-to-MongoDB ingestion and test-case generation flow, how its main components fit together, and what is needed to run it.

## 1. Purpose

The Jira integration lets a user:

1. Connect to a Jira Cloud site using an account email and API token.
2. Select a Jira project by its key or name.
3. Fetch and review Story issues.
4. Ingest the Stories and their embeddings into MongoDB Atlas.
5. Select one successfully ingested Story and generate test cases grounded in relevant examples from the existing test-case collection.
6. Review generated cases in the established table format.

Generated test cases are returned to the UI for review. They are **not** automatically inserted into MongoDB.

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

- Node.js and npm compatible with the project's installed dependencies.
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
| Session expired or not found | Revalidate Jira configuration to create a new temporary session. |

