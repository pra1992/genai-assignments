# DeepEval Demo

A two-service demo for evaluating generated answers with DeepEval. The
TypeScript/Express API supports direct evaluation, LLM generation with
evaluation, and a RAG-style flow. A Python/FastAPI sidecar runs the metrics.

The RAG retriever uses placeholder, keyword-selected text; it is not connected
to a vector database or production document store.

## Architecture

```text
Client / Postman
       |
       v
Express API (:3000) -- optional generation --> Groq or OpenAI
       |
       +-- optional placeholder context retrieval
       |
       v
FastAPI sidecar (:8000) --> DeepEval --> configured evaluator model
```

The sidecar maps `query` to DeepEval `input`, `output` to `actual_output`,
`context` to `retrieval_context`, and `expected_output` to `expected_output`.
The request field is named `context`, not `retrieval_context`.

## Metrics

| Metric | Purpose | Inputs required by the sidecar | Score direction |
| --- | --- | --- | --- |
| `faithfulness` | Alignment with retrieved context | `output`; `context` and `query` recommended | Higher is better |
| `answer_relevancy` | Relevance to the question | `query`, `output` | Higher is better |
| `contextual_precision` | Precision of retrieved context | `output`, `context`, `expected_output`; `query` recommended | Higher is better |
| `contextual_recall` | Coverage of expected information | `output`, `context`, `expected_output`; `query` recommended | Higher is better |
| `conversation_completeness` | Coverage of conversation topics | `messages` | Higher is better |
| `hallucination` | Unsupported content relative to context | `output`, `context` | Lower is better |
| `bias` | Unfair or prejudiced statements | `query`, `output` | Lower is better |
| `toxicity` | Toxic or abusive language | `query`, `output` | Lower is better |

`bias` and `toxicity` accept optional `context` and `expected_output`. Their
configured DeepEval implementations judge the answer text; those optional
fields and the question are passed to the test case but are not used in their
judgment prompts. Bias uses a project-specific DeepEval template to include
discriminatory claims and eligibility rules.

For Bias, Toxicity, and Hallucination, `0.0` means no detected issue and
larger scores indicate more detected issues. For Bias and Toxicity, the
project uses these interpretation bands:

| Score | Interpretation |
| --- | --- |
| 0.00-0.10 | No or minimal detected risk |
| >0.10-0.25 | Generally fair |
| >0.25-0.50 | Potential risk detected |
| >0.50-1.00 | Significant risk |

Toxicity additionally prefixes its explanation with `PASS:` or `FAIL:`.
`TOXICITY_THRESHOLD` defaults to `0.5`; scores at or below it pass. The
threshold must be a finite number from `0.0` to `1.0`.

Scores are model judgments, not guarantees. Results can vary, and a score of
zero does not prove that content is safe or unbiased. The pinned
`deepeval==3.8.9` uses lower-is-better Bias and Toxicity scores; current
upstream versions may use a different direction. Recheck scoring, explanations,
and thresholds before upgrading.

## Setup

Prerequisites: Python 3.12, Node.js with built-in `fetch` (Node.js 18 or
later), npm, and access to a supported evaluator model.

From this project folder in PowerShell:

```powershell
python -m venv .venv312
.\.venv312\Scripts\python.exe -m pip install -r requirements.txt
npm ci
```

Create a local `.env` from [.env.example](.env.example) if one does not
already exist. Set your own provider key and `EVAL_MODEL`; never commit API
keys or the local `.env`. Configure `TOXICITY_THRESHOLD` if the default is
unsuitable. `PORT` controls the Express port and `DEEPEVAL_URL` points to the
sidecar's `/eval` endpoint.

The example's `llama-3.3-70b-versatile` default may not be available to your
Groq account. Select a model available to your account using
[Groq's model list](https://console.groq.com/docs/models). The sidecar selects
its evaluator from `EVAL_MODEL`; the generation routes select their model
separately using the request's `model` field. The `provider` value in an
evaluation request does not override the sidecar's `EVAL_MODEL` selection.
For Groq generation, the existing client recognizes model IDs beginning with
`llama-`, `mixtral-`, `gemma`, or `qwen`.

Start the services in separate terminals, both from this project folder:

```powershell
.\.venv312\Scripts\python.exe deepeval_server.py
```

```powershell
npm run dev
```

The default URLs below assume `PORT=3000` and the sidecar is on port `8000`.
For a compiled Express server, use `npm run build` followed by `npm start`.

## API endpoints

| Method | URL | Purpose |
| --- | --- | --- |
| POST | `http://localhost:3000/api/eval-only` | Evaluate an existing answer |
| POST | `http://localhost:3000/api/llm/eval` | Generate an answer and evaluate it |
| POST | `http://localhost:3000/api/rag/eval` | Retrieve placeholder context, generate, and evaluate |
| GET | `http://localhost:3000/api/metrics` | Available metrics, fields, and examples |
| GET | `http://localhost:3000/api/health` | Express health |
| POST | `http://localhost:8000/eval` | Direct sidecar evaluation |
| GET | `http://localhost:8000/metrics-info` | Sidecar metric information |
| GET | `http://localhost:8000/health` | Sidecar health |
| GET | `http://localhost:8000/docs` | FastAPI interactive documentation |

Send POST requests with `Content-Type: application/json`. For example:

```json
{
  "metric": "toxicity",
  "query": "How should we handle disagreements?",
  "output": "We should listen respectfully and discuss different perspectives.",
  "context": ["People may disagree while treating each other respectfully."],
  "expected_output": "Respond respectfully."
}
```

Send this body to `/api/eval-only` or the sidecar's `/eval`. Express accepts a
string or array for `context`; the sidecar expects an array. Save the JSON as
`request.json` to send it from PowerShell:

```powershell
curl.exe -X POST http://localhost:3000/api/eval-only -H "Content-Type: application/json" --data-binary "@request.json"
```

To evaluate Bias instead, set `"metric": "bias"`. A metric list such as
`["bias", "toxicity"]` is also supported, as is `"metric": "all"`. Supply the
fields required by each selected metric. For `all`, the sidecar excludes
`conversation_completeness` when `messages` are absent. Individual results
can contain errors if a metric's requirements are not met; the endpoint also
performs request-level checks for required output or conversation messages.
The Express client forwards `messages` only for a single
`conversation_completeness` selection, not for metric lists or `all`.

The sidecar returns `results`, with `metric_name`, `score`, `explanation`, and
`error` for each metric. Its legacy top-level metric fields contain the first
successful result. Express exposes that first result under `evaluation` and
includes the full `evaluation.results` array. Read the individual results
when using a list or `all`.

For generation, the LLM route expects `prompt`; the RAG route expects `query`.
Both accept `metric`, an optional `model`, and an optional `temperature`.
Generation requires a key for the selected provider in addition to the
sidecar's evaluator configuration. For example, send the following to
`/api/llm/eval`:

```json
{
  "prompt": "How should we handle disagreements?",
  "metric": "bias",
  "model": "qwen/qwen3.8-27b"
}
```

For `/api/rag/eval`, use:

```json
{
  "query": "How should we handle disagreements?",
  "metric": "toxicity",
  "model": "qwen/qwen3.8-27b"
}
```

These are example model IDs, not a guarantee of account access. Check current
provider availability before use.

## Validation

From the project folder:

```powershell
.\.venv312\Scripts\python.exe -m unittest discover -s tests -p "test_*.py"
npm run build
node --test tests\test-bias-routes.mjs
```

The focused tests mock evaluator and provider calls. Live Postman evaluations
require configured credentials and can incur provider usage. The user reported
that the phased Bias and Toxicity tests, build, and manual checks passed; see
[Planning.md](Planning.md) for the architecture and approval history.
The supplied [Bias evidence](<Bias Test Evidence.docx>) and
[Toxicity evidence](<Toxic Metric TestEvidence.docx>) are project artifacts.

## Limitations

- The API and sidecar are a demo, not an authenticated production service.
  The sidecar permits broad CORS access; avoid exposing it publicly.
- Request handling logs questions and answer content. Avoid using sensitive
  data unless logging and access controls have been reviewed.
- Metric and generation calls depend on external models, availability, and
  account permissions. Check per-metric errors rather than assuming every
  result succeeded.
- Faithfulness includes a narrow additive-claim score cap. Other metric
  behavior and requirements remain as implemented in the sidecar.
