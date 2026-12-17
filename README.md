# RecruitBot — Resume RAG Application

RecruitBot is a resume ingestion and retrieval application with a React and TypeScript web frontend and a Node.js and TypeScript API. The system extracts and parses PDF resumes, stores structured profiles and embeddings in MongoDB, and supports BM25 and vector retrieval, hybrid ranking, and optional LLM-based candidate summaries.

## Contents

- [Capabilities](#capabilities)
- [Architecture](#architecture)
- [Frontend application](#frontend-application)
- [Ingestion lifecycle](#ingestion-lifecycle)
- [Retrieval implementation](#retrieval-implementation)
- [Requirements and setup](#requirements-and-setup)
- [Configuration](#configuration)
- [Run and test](#run-and-test)
- [HTTP API](#http-api)
- [MongoDB document](#mongodb-document)
- [Errors and observability](#errors-and-observability)
- [Repository layout](#repository-layout)
- [Current limitations and next boundary](#current-limitations-and-next-boundary)
- [Future plan](#future-plan)

## Capabilities

- React web application for resume ingestion, BM25/vector/hybrid search, pipeline results, and candidate profiles.
- Responsive search workspace with selectable retrieval modes, hybrid weights, result limits, candidate details, and privacy-conscious status/error feedback.
- PDF ingestion interface with file validation, progress, duplicate/success/error feedback, and retry behavior.
- Express HTTP server with versioned `/v1` routes.
- MongoDB connection lifecycle and database health check.
- PDF upload with file size and PDF extension/MIME checks.
- PDF text extraction using `pdf-parse`.
- Resume text normalization and deterministic field/skill parsing.
- Optional Groq-based LLM parsing, with deterministic-parser fallback in the full ingestion flow.
- OpenAI embeddings generated from structured resume fields and cleaned text.
- Resume metadata and embedding persistence in the MongoDB `resumes` collection.
- BM25, vector, and hybrid resume search, with reciprocal-rank fusion and optional LLM-based re-ranking and summaries.
- Retrieval readiness checks, query validation, experience filtering, fallback reporting, and per-stage search timings.
- Single-file and sequential multi-file ingestion endpoints.
- Request IDs, structured request logs, ingestion timings, and consistent error responses.
- Unit, integration, and opt-in live tests using Node's built-in test runner.

## Architecture

### Application overview

```text
Recruiter
   |
   v
recruitbot-web/ (React + TypeScript + Vite)
   |  HTTP requests to VITE_API_BASE_URL
   v
src/ (Express + TypeScript API)
   |                         |
   v                         v
MongoDB + Atlas indexes    OpenAI / optional Groq
```

The frontend and backend are separate npm projects in this repository. The frontend calls the existing `/v1` API; it does not implement parsing, ranking, embedding, or persistence logic itself. Configure the API URL through `recruitbot-web/.env` as described in [Frontend application](#frontend-application).

### Backend request lifecycle

```text
HTTP client (e.g. Postman)
          |
          v
Express app (src/app.ts)
  request ID -> request logger -> JSON/CORS middleware
          |
          +--> /v1/health and /v1/health/db
          |
          +--> /v1/resume/* routes
                   |
                   v
              Controller
                   |
                   v
          ResumeIngestionService
          1. Extract PDF text
          2. Clean text
          3. Parse resume fields
          4. Request OpenAI embedding
          5. Persist document
                   |
         +---------+----------+
         |                    |
         v                    v
   PDF/parse/embedding     MongoDB repository
       services            database.resumes
```

`src/server.ts` connects to MongoDB before opening the HTTP listener. The Express application and route wiring live in `src/app.ts`; that separation also lets tests start an ephemeral HTTP server without starting the production entry point.

The code is organized by responsibility:

- **Config:** loads environment values, configures PDF uploads, defines the supported skills, and manages the MongoDB client.
- **Middleware:** adds or propagates request IDs, logs completed requests, and formats uncaught HTTP errors.
- **Ingestion routes/controllers:** expose individual pipeline steps for development and a composed ingestion path for normal use.
- **Ingestion services:** extract PDF text, clean it, parse fields, and call the embedding provider.
- **Repository:** performs duplicate lookup and inserts resume documents into MongoDB.
- **Retrieval module:** queries Atlas Search and Atlas Vector Search indexes, fuses and re-ranks candidates, and optionally summarizes candidate fit.

## Frontend application

The frontend lives in `recruitbot-web/` and is built with React, TypeScript, Vite, Tailwind CSS, and Radix-based UI components. It has two main workflows:

- **Search:** choose BM25, vector, hybrid, or pipeline mode; configure available search options; inspect ranked results and open candidate profiles.
- **Ingestion:** validate and submit PDF resumes to the existing ingestion API, with progress and truthful success/error states.

The UI calls the backend rather than connecting directly to MongoDB or AI providers. Its API base URL defaults to `http://localhost:3000/v1`; set `VITE_API_BASE_URL` in `recruitbot-web/.env` to use another API origin. The frontend request timeout is currently 30 seconds. This is a client request timeout, not a guaranteed maximum duration for the full backend search pipeline.

Start the backend first as described in [Requirements and setup](#requirements-and-setup), then start the frontend in a second terminal:

```bash
cd recruitbot-web
npm install
npm run dev
```

Vite prints the local development URL when ready. Build the production frontend with `npm run build`; the generated files are written to `recruitbot-web/dist/`. No frontend hosting or backend proxy is configured by this repository.

## Ingestion lifecycle

The end-to-end endpoint runs these steps in order:

1. **Receive PDF:** Multer accepts the multipart `file` field, checks that the original filename ends in `.pdf` and that the declared MIME type is `application/pdf`, enforces `MAX_UPLOAD_SIZE_MB`, and saves it under `uploads/` using a generated UUID filename.
2. **Extract text:** `pdf-parse` reads the uploaded file and returns extracted text.
3. **Clean text:** removes control characters, normalizes line endings and whitespace, reduces repeated blank lines, and trims the result.
4. **Parse metadata:** the deterministic parser looks for fields such as name, email, phone, role, company, education, experience, job titles, and skills. Skills are matched against the list in `src/config/skills.ts`.
5. **Generate embedding:** the backend sends structured fields together with the cleaned resume text to OpenAI's embeddings API. The vector length is checked against `EMBEDDING_DIMENSION`.
6. **Persist:** the repository checks for a document with the same `fileName` and cleaned `rawText`; if none exists, it inserts the structured fields, embedding, model/dimension metadata, and timestamps into MongoDB.
7. **Clean up temporary file:** the composed ingestion and extraction endpoints remove their uploaded file after processing.

When `USE_LLM_PARSER=true`, the composed ingestion flow tries the Groq parser first and falls back to the deterministic parser if the LLM step fails. The LLM parser validates the response and grounds extracted values against the source text. The standalone `/resume/llm-parse` endpoint uses the deterministic parser when LLM parsing is disabled.

The batch endpoint accepts up to 10 PDFs per request and processes them sequentially. A failure for one file is represented in that file's result and does not prevent subsequent files from being processed.

## Retrieval implementation

The retrieval module searches the same MongoDB collection used by ingestion. It combines lexical BM25 results from MongoDB Atlas Search with semantic nearest-neighbor results from Atlas Vector Search. Query embeddings are generated on demand with the configured OpenAI embedding model; stored resume embeddings are not regenerated during search.

The end-to-end `POST /v1/search` flow:

1. Validates the query, filters, and search options.
2. Runs BM25 search and query-embedding/vector search in parallel.
3. Merges and deduplicates candidates, then applies reciprocal-rank fusion to select a re-ranking pool.
4. Uses the configured chat model to re-rank candidates. If a retrieval branch or the LLM re-ranker fails, the response reports warnings and uses the available retrieval results or a deterministic ordering.
5. Loads candidate profiles and returns ranked results. If `options.summarize` is `true`, it also requests a query-grounded fit summary for each result.

By default, the two retrieval branches each return up to 20 candidates, up to 10 candidates are re-ranked, and up to 5 results are returned. The request can override these limits with `options.bm25TopK`, `options.vectorTopK`, `options.rerankTopN`, and `options.finalTopK`. `options.summaryStyle` can be `short` or `detailed`. The only supported end-to-end filter is `filters.minYearsExperience`.

### Configure MongoDB Atlas indexes

Create both search indexes on the collection configured by `MONGODB_COLLECTION_NAME` (default: `resumes`):

- **Atlas Search (BM25):** use [bm25-index.json](./src/modules/retrieval/bm25-index.json). The default index name is `resume_bm25_retrieval`; override it with `BM25_SEARCH_INDEX`.
- **Atlas Vector Search:** use [vector-index.json](./src/modules/retrieval/vector-index.json). The default index name is `resume_vector_index`; override it with `VECTOR_SEARCH_INDEX`. Its vector dimensions must match `EMBEDDING_DIMENSION` (default `1536`), and the index must filter on `embeddingModel` and `embeddingDimension` so incompatible embeddings are excluded.

Wait until both indexes are queryable before using the end-to-end search endpoint. The MongoDB database user needs permission to inspect index status and run Atlas Search and Vector Search queries. `GET /v1/search/readiness` reports whether retrieval is ready.

### Search example

```bash
curl -X POST http://localhost:3000/v1/search \
  -H "Content-Type: application/json" \
  -d '{
    "query": "Senior QA architect with RAG, DeepEval and MCP experience",
    "filters": { "minYearsExperience": 5 },
    "options": { "summarize": true, "summaryStyle": "short" }
  }'
```

The response contains ranked profiles, the retrieval sources used for each result (`bm25`, `vector`, or both), fallback warnings, and timings for embedding, retrieval, re-ranking, and summarization. See [Retrieval Module](./src/modules/retrieval/README.md) for additional index and data notes.

For queries containing at least two recognized skills, the candidate pipeline prioritizes retrieved resumes that mention more of those skill terms in their stored full text. Results include the requested and found terms; mentions do not establish proficiency and partial matches are retained. Matching uses the configured skill vocabulary and exact, case-insensitive terms, not synonyms. Alternative or exclusion queries are not adjusted by this rule. This only reorders the retrieved pool, so it cannot recover matches that retrieval missed.

Summarization receives the detected full-text skill mentions as additional context. Some common explicit contradictions or unsupported listed-skill claims are rejected and shown as summary failures. This check is not comprehensive; AI-generated claims still require review against the resume.

OpenAI chat requests have separate deadlines: 15 seconds for re-ranking and 10 seconds per summary. A timeout uses the existing re-ranking fallback or summary-failure warning. These are provider-request limits, not a deadline for the entire search.

## Requirements and setup

- Node.js 18 or newer (the project uses built-in `fetch`, `FormData`, and the `node:test` runner).
- The frontend uses Vite 7, which requires Node.js `^20.19.0` or `>=22.12.0`; use a Node version meeting this requirement to run or build `recruitbot-web`.
- npm.
- MongoDB; MongoDB Atlas is required for the retrieval indexes and search endpoints.
- An OpenAI API key for embedding generation.
- Optional: a Groq API key if enabling LLM parsing.

Install dependencies:

```bash
npm install
```

Create a local `.env` file from `.env.example`, then fill in the required MongoDB and OpenAI values. Do not commit `.env` or provider credentials.

Start the development server:

```bash
npm run dev
```

The server connects to MongoDB before listening on `PORT` (default `3000`). A failed or missing MongoDB configuration prevents the server from starting.

Build and run the compiled server:

```bash
npm run build
npm start
```

## Configuration

Configuration is loaded by `src/config/env.ts` via `dotenv`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port. |
| `NODE_ENV` | `development` | Runtime environment label. |
| `MONGODB_URI` | Empty | MongoDB connection string; required to start the server. |
| `MONGODB_DB_NAME` | `resume_rag` | Database name. |
| `openAI_API_KEY` | Empty | OpenAI API key; required when generating embeddings. Note the casing used by the current implementation. |
| `openAI_EMBED_MODEL` | `text-embedding-3-small` | Embedding model name. Note the casing used by the current implementation. |
| `EMBEDDING_DIMENSION` | `1536` | Expected vector size; vectors with another length are rejected. |
| `MONGODB_COLLECTION_NAME` | `resumes` | MongoDB collection shared by ingestion and retrieval. |
| `BM25_SEARCH_INDEX` | `resume_bm25_retrieval` | Name of the MongoDB Atlas Search index. |
| `VECTOR_SEARCH_INDEX` | `resume_vector_index` | Name of the MongoDB Atlas Vector Search index. |
| `openAI_CHAT_MODEL` | `gpt-4o-mini` | OpenAI chat model used for re-ranking and optional summaries. |
| `MAX_SEARCH_QUERY_LENGTH` | `1000` | Maximum accepted search query length. |
| `USE_LLM_PARSER` | `false` | Enables the optional Groq parser for the composed ingestion flow. |
| `GROQ_API_KEY` | Empty | Groq API key used when LLM parsing is enabled. |
| `GROQ_MODEL` | `meta-llama/llama-4-scout-17b-16e-instruct` | Groq chat model. |
| `MAX_UPLOAD_SIZE_MB` | `5` | Maximum size of each uploaded PDF. |

`src/config/env.ts` reads the OpenAI settings from the exact variable names `openAI_API_KEY` and `openAI_EMBED_MODEL`. Keep this casing in `.env`; environment variable names are case-sensitive on many deployment platforms.

## Run and test

Run the standard test command:

```bash
npm test
```

This compiles TypeScript with `tsc` and then runs the `tests/*.test.cjs` files using `node --test`. Unit and integration tests use synthetic resume content and mock the external API/database boundaries.

The live ingestion integration test writes to MongoDB and calls OpenAI. It is skipped unless explicitly enabled:

```powershell
$env:RUN_LIVE_INGESTION_TEST = "1"
npm test
```

Only enable the live test when `.env` contains valid service credentials and you intend to create and remove a temporary synthetic test document in the configured database. The test removes the document it creates.

The live retrieval test requires an already-ingested sample resume and queryable Atlas indexes. It is skipped unless enabled:

```powershell
$env:RUN_LIVE_RETRIEVAL_TEST = "1"
npm test
```

The test searches `/v1/search` with summaries enabled. Set `LIVE_EXPECTED_NAME` to override its default expected candidate name (`Rajesh Mohan Kumar`). Run it only with valid MongoDB, OpenAI embedding, and OpenAI chat configuration.

For the frontend, run `npm test`, `npm run lint`, and `npm run build` in `recruitbot-web`. For deterministic browser tests, install the Playwright Chromium browser with `npx playwright install chromium` and run `npm run test:e2e`. The browser tests start their own frontend server on port 4179, intercept API calls with synthetic responses, and block other external requests; they do not verify live services.

## HTTP API

All routes are prefixed with `/v1`. JSON endpoints use `Content-Type: application/json`; upload endpoints use `multipart/form-data`.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Application health and uptime. |
| `GET` | `/health/db` | MongoDB ping status and latency; returns `503` if unavailable. |
| `GET` | `/resume/health` | Resume ingestion module health. |
| `POST` | `/resume/upload` | Validate and receive a PDF under multipart field `file`; returns basic upload metadata. This endpoint does not run ingestion. |
| `POST` | `/resume/extract` | Upload a PDF as `file`, extract text, return `rawText` and character count. |
| `POST` | `/resume/clean` | Clean JSON `{ "rawText": "..." }`. |
| `POST` | `/resume/skills` | Detect configured skills in JSON `{ "rawText": "..." }`. |
| `POST` | `/resume/parse` | Parse JSON `{ "rawText": "..." }` with the deterministic parser. |
| `POST` | `/resume/llm-parse` | Parse JSON `{ "rawText": "..." }` using the optional LLM parser when enabled; otherwise uses the deterministic parser. |
| `POST` | `/resume/embed` | Generate an embedding from JSON resume fields and `rawText`. |
| `POST` | `/resume/store` | Store supplied `fileName`, `rawText`, `resume` metadata, and an embedding vector. |
| `POST` | `/resume/inject` | Complete single-PDF ingestion; multipart field `file`. |
| `POST` | `/resume/inject/batch` | Ingest 1–10 PDFs; repeat multipart field `files`. |
| `GET` | `/search/readiness` | Reports whether the retrieval indexes and embedding configuration are ready. |
| `POST` | `/embeddings` | Generate an embedding for JSON `{ "input": "..." }`. |
| `POST` | `/search/bm25` | Search resumes using Atlas Search; accepts `query`, optional `topK`, and optional `filters.minYearsExperience`. |
| `POST` | `/search/vector` | Search using an on-demand query embedding and Atlas Vector Search; accepts only `query` and optional `topK`. |
| `POST` | `/search/hybrid` | Debug endpoint returning separate BM25 and vector result lists and retrieval timings. |
| `POST` | `/search/candidates` | Return the merged, deduplicated hybrid candidate pool and timings. |
| `POST` | `/search/rerank` | Re-rank a supplied candidate list with the configured chat model. |
| `POST` | `/search/summarize` | Generate a query-grounded summary for a supplied candidate. |
| `POST` | `/search` | Run the complete hybrid retrieval, fusion, re-ranking, and optional summarization flow. |
| `GET` | `/candidate/:id` | Return a candidate profile by MongoDB ID. |

### Complete ingestion example

```bash
curl -X POST http://localhost:3000/v1/resume/inject \
  -F "file=@./resume.pdf;type=application/pdf"
```

A successful response includes the created/existing `resumeId`, a small metadata summary, pipeline timings, and the request ID:

```json
{
  "success": true,
  "message": "Resume ingestion completed",
  "requestId": "request-id",
  "resumeId": "mongodb-object-id",
  "data": {
    "name": null,
    "role": null,
    "company": null,
    "totalExperience": null,
    "skillsCount": 0,
    "embeddingModel": "text-embedding-3-small",
    "embeddingDimension": 1536
  },
  "timings": {
    "extractMs": 0,
    "cleanMs": 0,
    "parseMs": 0,
    "embeddingMs": 0,
    "mongoInsertMs": 0,
    "totalMs": 0
  }
}
```

The numeric values above are illustrative. Parsed values depend on the input resume and the parser's supported patterns.

### Batch ingestion example

```bash
curl -X POST http://localhost:3000/v1/resume/inject/batch \
  -F "files=@./resume-one.pdf;type=application/pdf" \
  -F "files=@./resume-two.pdf;type=application/pdf"
```

The batch response reports submitted, succeeded, and failed counts, plus one result per input file. The request returns a per-file result list even when some files fail.

### Manual pipeline endpoints

The extraction, cleaning, parsing, embedding, and storage routes are exposed separately to support development and testing. For example, `/resume/clean`, `/resume/skills`, `/resume/parse`, `/resume/embed`, and `/resume/store` accept JSON requests. The `/resume/store` endpoint requires a numeric embedding array whose length equals `EMBEDDING_DIMENSION`; the complete `/resume/inject` route is the normal end-to-end path.

The Postman collection is [HRDataRAGApplicationBackend.postman_collection.json](./HRDataRAGApplicationBackend.postman_collection.json). It contains a mix of implemented requests and phase placeholders; use the route table and source implementation as the current API reference.

## MongoDB document

Resume records are inserted into the `resumes` collection in the configured database. The stored document has this shape:

```json
{
  "_id": "ObjectId",
  "fileName": "resume.pdf",
  "rawText": "cleaned extracted resume text",
  "name": null,
  "email": null,
  "phone": null,
  "location": null,
  "company": null,
  "role": null,
  "education": null,
  "totalExperience": null,
  "relevantExperience": null,
  "skills": [],
  "jobTitles": [],
  "experienceSummary": null,
  "embedding": [0.0],
  "embeddingModel": "text-embedding-3-small",
  "embeddingDimension": 1536,
  "createdAt": "Date",
  "updatedAt": "Date"
}
```

Nullable metadata is stored as `null`; skill and job-title fields are stored as arrays. The repository's current duplicate check uses the pair of original filename and cleaned text. It is an application-level lookup rather than a unique database constraint. The upload screen does not use browser history to decide whether a resume exists: a previously uploaded file can be submitted again after its MongoDB record is deleted. For an existing match, `/resume/inject` returns HTTP 409 with `DUPLICATE_RESUME` instead of inserting another record. The `/resume/store` and batch endpoints return a `duplicate` boolean for each successful result.

## Errors and observability

- A caller may provide `x-request-id`; otherwise the server generates a UUID. The value is returned in the response header and, where applicable, the JSON response.
- Request logs are JSON lines containing method, path, status, duration, request ID, and (for the complete single-file ingestion endpoint) stage timings. Query strings and request/response payloads are not included.
- Candidate profile paths are logged as `/v1/candidate/:id` instead of including resume IDs, including in error logs.
- Upload and processing errors use stable `errorCode` values such as `FILE_REQUIRED`, `INVALID_FILE_TYPE`, `FILE_TOO_LARGE`, `RESUME_EXTRACTION_FAILED`, `RESUME_PARSE_FAILED`, `EMBEDDING_FAILED`, and `INGESTION_FAILED`.
- Typical status codes include `400` for invalid/missing request input, `413` for size limits, `415` for non-PDF uploads, `422` for extraction/parsing/embedding input errors, `502` for provider failures, `503` for unavailable configuration or database health, and `504` for a timed-out standalone AI request.
- Temporary PDF files created by extraction and injection are removed after processing. `/resume/upload` is an upload-only endpoint and does not use the extraction/injection cleanup path.
- Pipeline results show backend request ID and total timing; pipeline errors show the backend request ID when available. Use the ID to investigate in access-controlled server logs.
- No frontend metrics sink, dashboards, alert thresholds, or operational owner are configured in this repository. Before enabling monitoring, agree on an owner and baseline for error/degraded rates and latency, then alert on deviations. Collect only aggregate status, warning category, result count and latency; do not use request IDs as metric labels or log queries, candidate IDs, resume text, summaries, or contact details. Review existing backend logs and their access controls against the same privacy policy.

## Repository layout

```text
src/
  app.ts                              Express middleware and route registration
  server.ts                           MongoDB startup, HTTP listener, shutdown
  config/
    database.ts                       MongoDB client and health status
    env.ts                            Environment variable loading/defaults
    multerConfig.ts                   PDF upload storage and size/type checks
    skills.ts                         Supported deterministic skill vocabulary
  middleware/
    AppError.ts                       Application error type
    errorHandler.ts                   Central HTTP error responses
    logger.ts                         Structured request completion logs
    requestId.ts                      Request ID creation/propagation
  modules/ingestion/
    controllers/                      HTTP handlers
    repositories/                     MongoDB persistence
    routes/                           Resume API route definitions
    services/                         PDF, parser, embedding, ingestion services
    types/                            Parsed resume types
    utils/                            Text cleaning and regex helpers
  modules/retrieval/
    controllers/                      Retrieval and search HTTP handlers
    repositories/                     Atlas Search, vector, and profile queries
    routes/                           Search API route definitions
    services/                         Hybrid search, ranking, and summaries
    bm25-index.json                   Atlas Search index definition
    vector-index.json                 Atlas Vector Search index definition
    README.md                         Retrieval index and data notes
recruitbot-web/
  src/
    features/ingestion/                PDF upload and ingestion workflow
    components/features/               Search, results, candidate and shared UI
    lib/api/                           Frontend API clients and pipeline logic
    hooks/                             Search and hybrid-weight hooks
    pages/                             Search workspace
  tests/                               Frontend unit/contract tests
  e2e/                                 Synthetic Playwright browser tests
tests/
  fixtures/                            Synthetic PDF fixture
  phase14-errors.test.cjs              Error contracts and failure cases
  phase15-logging.test.cjs              Request tracing and log privacy
  phase16-integration.test.cjs           Mocked end-to-end API integration
  phase16-live.test.cjs                  Opt-in MongoDB/OpenAI integration test
  phase16-unit.test.cjs                  Parser, cleaner, embedding, repository unit tests
```

TypeScript source is compiled from `src/` into `dist/` using the strict compiler configuration in `tsconfig.json`. `dist/` is generated output and is not the source of truth.

## Current limitations and next boundary

- Retrieval requires MongoDB Atlas Search and Vector Search indexes to be provisioned and queryable; index provisioning is not automated by the application.
- Search results rank resume candidates and can summarize candidate fit; they are not a general-purpose answer-generation or citation system.
- Deterministic parsing is rule- and vocabulary-based; it is not a general-purpose resume understanding system.
- PDF validation checks the filename extension and client-declared MIME type; those checks do not establish that the file's bytes are a valid or safe PDF.
- The upload-only `/resume/upload` endpoint leaves its uploaded file in `uploads/`; the extraction and ingestion flows remove their temporary files.
- The API does not include authentication or authorization. Deploy it only in an appropriately protected environment.
- Duplicate detection is based on filename plus cleaned text, so identical content with different filenames is not considered a duplicate.
- Search results and AI-generated summaries are decision-support material, not proof of skills, proficiency, or candidate suitability. A listed or matched skill mention must be checked against the resume; hiring decisions require human review.
- The frontend has automated keyboard, responsive, reduced-motion, touch-target, and contrast checks, but no physical screen-reader review or formal accessibility audit has been completed. The 200% zoom check used CSS emulation rather than browser zoom.
- The frontend build has existing dependency-comment and bundle-size warnings. They are documented rather than treated as evidence of a failed build.

### Open Phase 22 verification items

Automated regression and authorized read-only live smoke checks have passed and Phase 29 was approved. Phase 22 remains open; these checks did not establish search quality, operational monitoring, or live-write ingestion. The following work remains:

1. **Search-quality baseline (deferred):** Complete and validate the recruiter-reviewed, de-identified relevance labels, keeping evaluation queries separate from tuning queries. For the agreed 0–3 scale, grades 2–3 count as relevant. The provisional targets are Recall@20 >= 0.80, Precision@5 >= 0.60, NDCG@5 >= 0.70, zero duplicate IDs, and zero unsupported summary claims. Compare BM25, vector, hybrid and candidate-pipeline results on the same evaluation cases, and record false positives, missed matches and unsupported claims. Define the cutoff for each mode explicitly: the pipeline's default pool may contain up to 20 results from each retriever, so the combined pool is not automatically a top-20 list. No quality metrics or improvement claims have been established yet.
2. **Live ingestion test (deferred):** Run the opt-in synthetic ingestion test described in [Run and test](#run-and-test) when authorized. It calls OpenAI and writes a uniquely named synthetic record to MongoDB, then attempts cleanup; verify cleanup if the test is interrupted or fails. The empty-upload validation check does not verify live ingestion. The standard test suite skips both opt-in live tests unless enabled.
3. **Monitoring and operations:** No metrics sink, dashboards, alert thresholds, or operational owner are configured. Prometheus, Grafana and Alertmanager are possible self-hosted tools, but have not been selected or installed. Agree on an owner and privacy-safe success, degraded, error and latency baselines before configuring metrics and alerts. Review access controls and existing logs: older profile request logs may contain candidate IDs, and ingestion request logs include uploaded filenames.
4. **Remaining reliability and quality review:** A live default-settings search returned results and summaries without warnings, but a successful run does not establish a latency baseline or guarantee future provider availability. The 15-second re-ranking and 10-second summary deadlines do not limit total pipeline time, and the frontend currently times out after 30 seconds. Monitor and investigate timeouts and degraded responses when monitoring is available. Skill mentions are exact, vocabulary-limited matches within the retrieved pool, not proof of proficiency; continue reviewing ranking and AI summaries against the full resume.

## Future plan

This is a forward-looking checklist, not a statement that the work is underway or complete. Preserve the existing UI and API contracts unless a separately approved change requires otherwise.

1. **Complete manual accessibility and visual review:** Use an agreed supported browser/screen-reader combination for the search and ingestion flows; verify semantics, announcements, focus order/restoration, contrast, and keyboard operation. Test actual browser zoom at 200% (and reflow at narrow widths), rather than relying only on CSS emulation. Compare the approved logo, palette, and layouts against the supplied references. Record findings first, then make focused frontend fixes and rerun targeted and full regression checks.
2. **Establish the recruiter-reviewed quality baseline:** Follow the privacy, de-identification, train/evaluation separation, relevance-label, metric, and threshold requirements in Phase 22 above. Compare retrieval modes and the candidate pipeline on the same cases before changing ranking behavior. Do not present skill mentions as proficiency or claim search improvement without measured, reviewed evidence.
3. **Plan privacy-safe monitoring and reliability work:** Select an operational owner and telemetry destination before implementation. Define aggregate success/error/degraded/warning/result-count/latency measures, access controls, retention, alert thresholds, and response procedures; exclude search queries, resume/profile data, candidate IDs, summaries, and request IDs as metric labels. Measure end-to-end latency and compare it with the frontend's 30-second timeout and provider request deadlines before proposing timeout or retry changes.
4. **Run live ingestion only with explicit authorization:** Document the target environment, synthetic input, uniquely identifiable record, cleanup procedure, and verification of cleanup before enabling the opt-in test. Do not use the normal UI to upload a real resume as a substitute for the synthetic integration test.
5. **Close with an evidence-based release review:** Run backend and frontend automated suites, deterministic Playwright tests, any approved live checks, accessibility review, and quality evaluation that is actually in scope. Report skipped checks and open risks clearly, then request user approval before any deployment or data-writing test.

Implementation sequencing for frontend follow-ups is detailed in [the frontend implementation plan](./FRONTEND_WEB_INSTRUCTIONS_FINAL_V2_PHASE_VISIBLE.md#future-plan-deferred-work-not-yet-implemented). Backend ranking, telemetry, data-model, and timeout changes require their own approved design and must not be presented as frontend-only work.
