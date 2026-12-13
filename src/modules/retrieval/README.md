# Retrieval Module

Ingestion and retrieval use `MONGODB_COLLECTION_NAME` (default: `resumes`)
in the configured MongoDB database.

Existing resumes without a name remain unchanged and return `name: null` for
review. In MongoDB Compass, use this filter on the collection to identify
records with missing or blank names:

```json
{ "$or": [{ "name": null }, { "name": { "$regex": "^\\s*$" } }] }
```

New resume ingestion rejects missing or blank names with `RESUME_NAME_REQUIRED`.
If automatic extraction fails, review the resume and supply its name using
the existing resume store workflow.

## Candidate profile

`GET /v1/candidate/:id` returns stored profile and contact fields without raw
resume text or embeddings. Invalid IDs return `INVALID_RESUME_ID` (400);
missing candidates return `CANDIDATE_NOT_FOUND` (404). The response is marked
`Cache-Control: no-store`. This backend has no authentication: restrict access
to a trusted environment. Structured projects, certifications, and employment
timelines are not stored by the current ingestion pipeline.

## BM25 index

Create an Atlas Search index on the existing `resumes` collection using
`bm25-index.json` as its definition. Its default name is
`resume_bm25_retrieval`; set `BM25_SEARCH_INDEX` to use another name with
the same mappings. Wait until the index is queryable before calling
`POST /v1/search/bm25`. The database user needs permission to inspect search
indexes and run search queries.

The optional `filters.minYearsExperience` applies to the numeric
`totalExperience` field. `matchedSkills` lists stored skills sharing at least
one case-insensitive alphanumeric token with the query; it does not imply
that every skill in the list independently caused the search match.

## Vector index

Use an Atlas Vector Search index on `resumes`, named `resume_vector_index` by
default. `vector-index.json` provides the minimum required fields for a new
index; retain existing fields when updating an index used by other clients.
Override the name with `VECTOR_SEARCH_INDEX` if needed. The vector dimension in the index
must match `EMBEDDING_DIMENSION`; the provided definition uses 1536. The
`embeddingModel` and `embeddingDimension` filter fields are required to
exclude incompatible stored embeddings. Wait until the index is queryable
before calling `POST /v1/search/vector`.

The endpoint generates one query embedding on demand and uses approximate
nearest-neighbor search; it does not regenerate or return resume embeddings.
Only `query` and `topK` are supported by this endpoint; unsupported filters
are rejected rather than ignored.
