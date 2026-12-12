# HR Data RAG Backend

A Node.js and TypeScript backend for ingesting PDF resumes into MongoDB and searching them with retrieval-augmented generation (RAG) techniques. It extracts resume text, cleans and parses it, generates and stores embeddings, then supports BM25 and vector retrieval, hybrid ranking, and optional LLM-based candidate summaries.

## Contents

- [Capabilities](#capabilities)
- [Architecture](#architecture)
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

## Capabilities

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

## Requirements and setup

- Node.js 18 or newer (the project uses built-in `fetch`, `FormData`, and the `node:test` runner).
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

Nullable metadata is stored as `null`; skill and job-title fields are stored as arrays. The repository's current duplicate check uses the pair of original filename and cleaned text. It is an application-level lookup rather than a unique database constraint.

## Errors and observability

- A caller may provide `x-request-id`; otherwise the server generates a UUID. The value is returned in the response header and, where applicable, the JSON response.
- Request logs are JSON lines containing method, path, status, duration, request ID, and (for the complete single-file ingestion endpoint) stage timings. Query strings and request/response payloads are not included.
- Upload and processing errors use stable `errorCode` values such as `FILE_REQUIRED`, `INVALID_FILE_TYPE`, `FILE_TOO_LARGE`, `RESUME_EXTRACTION_FAILED`, `RESUME_PARSE_FAILED`, `EMBEDDING_FAILED`, and `INGESTION_FAILED`.
- Typical status codes include `400` for invalid/missing request input, `413` for size limits, `415` for non-PDF uploads, `422` for extraction/parsing/embedding input errors, `502` for provider failures, and `503` for unavailable configuration or database health.
- Temporary PDF files created by extraction and injection are removed after processing. `/resume/upload` is an upload-only endpoint and does not use the extraction/injection cleanup path.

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
