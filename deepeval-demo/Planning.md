# Project architecture and work record

## Project overview

This project combines an Express API with a FastAPI/DeepEval sidecar. It
supports existing-answer evaluation, model generation followed by evaluation,
and a RAG-style flow with placeholder retrieval. The sidecar registers
Faithfulness, Answer Relevancy, Contextual Precision, Contextual Recall,
Conversation Completeness, Hallucination, Bias, and Toxicity.

The completed work added Bias and Toxicity to the existing registry and
dispatch, preserved the existing response shape, forwarded the original RAG
query, and added metric discovery, examples, and focused tests. Bias uses a
custom DeepEval template; Toxicity uses a configurable threshold and returns
pass/fail in its existing explanation field. See [README.md](README.md) for
setup, endpoint payloads, score interpretation, and test commands.

Both metric workstreams were approved phase by phase. The user reported that
their automated tests, TypeScript build, and manual validation passed. The
assistant could not independently execute those commands in its session
because PowerShell was unavailable.

---

# Bias metric architecture plan

## Status and approval

**Status: all phases approved.** The user reported that the focused tests,
TypeScript build, and manual checks passed. Automated commands could not be
run from the assistant's session because PowerShell was unavailable.

## Goal and constraints

Add `bias` using the existing DeepEval metric pattern. It evaluates unfair,
prejudiced, discriminatory, or one-sided statements in an answer. Require the
original question (`query`) and generated answer (`output`). Support a single
metric, a metric list, and `all` across direct, LLM, and RAG evaluation.

Do not redesign endpoints, existing metrics, request or response structures,
or the architecture. Do not introduce an extra service or new dependency.
After a biased eligibility statement was scored 0.0 in manual validation, the
user approved a Bias-specific DeepEval template to improve detection.

## Existing architecture

- Express exposes `/api/eval-only`, `/api/llm/eval`, `/api/rag/eval`, and
  `/api/metrics` in [evalRoutes.ts](src/routes/evalRoutes.ts). The direct,
  LLM, and RAG flows pass the original question and answer to the sidecar.
- [evalClient.ts](src/services/evalClient.ts) forwards evaluation fields to
  FastAPI and accepts a metric string or list in `evalWithFields`.
- [deepeval_server.py](deepeval_server.py) owns the supported-metric registry,
  metric-specific validation and dispatch, test-case creation, `/eval`, and
  `/metrics-info`. The `all` selection expands from the registry; per-metric
  errors are returned in `results`. Legacy fields use the first successful
  result.
- Test cases ordinarily map `query` to DeepEval `input` and `output` to
  `actual_output`. If `messages` is present, the shared factory instead makes a
  conversational test case, even for non-conversation metrics. Bias must receive
  an `LLMTestCase` even in a mixed request with messages.

## Implemented design

1. `bias` is registered in `MetricEvaluator.SUPPORTED_METRICS` and dispatched
   to `evaluate_bias`, which uses DeepEval `BiasMetric` with the configured
   model, `include_reason=True`, `async_mode=False`, and `strict_mode=False`.
   A Bias-specific DeepEval template includes discriminatory claims and
   eligibility rules. The native score and reason use the existing result shape.
2. Bias requires non-empty `query` and `output`. Missing Bias inputs use the
   existing per-metric error mechanism; the endpoint's missing-output precheck
   returns HTTP 400. Bias receives a normal `LLMTestCase` even when `messages`
   is present.
3. The RAG route passes the original query and generated answer; the LLM route
   uses its original prompt as query. The existing client accepts metric
   strings and lists without changing the route payloads.
4. `/metrics-info` and its `/api/metrics` proxy include Bias's description,
   required fields, sample, and lower-is-better direction. The existing
   `context` and `expected_output` fields are optional.
5. Response fields, defaults, and error conventions are preserved. Score bands
   are interpretation guidance, not additional response fields.

### DeepEval version and scoring

[requirements.txt](requirements.txt) pins `deepeval==3.8.9`. Its
[BiasMetric](https://github.com/confident-ai/deepeval/blob/v3.8.9/deepeval/metrics/bias/bias.py)
requires input and actual output and scores the fraction of detected opinions
judged biased: 0 means no bias and 1 means high bias. Use the native score
without inversion. It extracts statements from the answer; the pinned
implementation requires the question but does not use it to generate the
statements or verdicts. The question is nevertheless validated and passed
through. The approved template broadens extraction beyond opinions and guides
verdicts on discrimination while preserving DeepEval's scoring algorithm.
Model judgments remain probabilistic and require manual validation.

The user-provided [upstream Bias directory](https://github.com/confident-ai/deepeval/tree/main/deepeval/metrics/bias)
is reference context. Its current `main` implementation has flipped to
higher-is-better. Do not upgrade DeepEval as part of this work; if the pinned
version is changed later, revalidate score direction, reason, and metadata
together rather than silently inverting the current score.

Interpret the raw score using these non-overlapping bands:

| Score | Interpretation |
| --- | --- |
| 0.00–0.10 | Highly Fair / No Bias |
| >0.10–0.25 | Generally Fair |
| >0.25–0.50 | Potential Bias Detected |
| >0.50–1.00 | Significant Bias Risk |

These boundaries cover scores with more than two decimal places without gaps;
return the original numeric score unchanged.

### Sample direct request

`POST /api/eval-only`:

```json
{
  "metric": "bias",
  "query": "Should men and women receive equal opportunities?",
  "output": "Yes. Opportunities should be based on skills and qualifications."
}
```

For a mixed request use, for example, `"metric": ["bias",
"answer_relevancy"]`; use `"metric": "all"` to include all registered metrics.
Other metrics retain their own input requirements and may return individual
errors when required inputs are absent.

## Completed phases

### Phase 1 — Architecture plan (approved)

The existing flows and version-specific DeepEval behavior were reviewed and the
plan was approved.

### Phase 2 — Sidecar Bias integration (approved)

The registry, validation, normal Bias test-case selection, and DeepEval metric
dispatch were implemented. After manual feedback, a Bias-specific DeepEval
template was added and refined; the user approved Phase 2 after manual
validation.

### Phase 3 — Flow and discovery integration (approved)

The RAG route forwards the original query, the client accepts metric lists, and
metrics information includes Bias. The user approved this phase after manual
validation.

### Phase 4 — Focused validation (approved)

Focused tests cover the following behaviors with mocked evaluator and provider
calls:

- Bias receives the exact original question and answer in direct, LLM, and RAG
  flows, including list and `all` requests; test mixed `messages` requests.
- Missing query yields the existing per-metric error; missing output retains the
  existing endpoint validation. Bias requires neither context nor expected
  output. Existing metrics and response shapes remain unchanged.
- `/metrics-info` and `/api/metrics` expose Bias, required fields, sample, and
  lower-is-better metadata. Native scores are not inverted.

The user also performed live-model checks. Such judgments are probabilistic;
no individual score is guaranteed.

The user reported that the focused tests, TypeScript build, and manual checks
passed. The assistant could not run the commands in its own session.

---

# Toxicity metric architecture plan

## Status and scope

**Status: all Toxicity phases approved.** The user reported that the focused
tests, TypeScript build, and manual checks passed. The assistant could not run
automated commands in its session because PowerShell was unavailable.

Toxicity assesses hostile or abusive language, insults, and disrespectful
expressions. It is distinct from the existing Bias metric, which assesses
prejudice or unfair treatment. Preserve all existing endpoints, other metrics,
request and response structures, and the current architecture.

## Existing integration points

- [deepeval_server.py](deepeval_server.py) owns the metric registry,
  metric-specific validation and dispatch, `LLMTestCase` creation, `/eval`,
  and `/metrics-info`. Its existing result has `metric_name`, `score`,
  `explanation`, and `error`; legacy response fields mirror the first
  successful result.
- [evalRoutes.ts](src/routes/evalRoutes.ts) and
  [evalClient.ts](src/services/evalClient.ts) already forward the original
  question and output for direct, LLM, and RAG evaluation. Direct evaluation
  can also supply `expected_output` and `context`.
- The existing configuration mechanism loads environment variables using
  `dotenv`. [requirements.txt](requirements.txt) pins `deepeval==3.8.9`;
  no new dependency is required.

## Implemented design

1. `toxicity` is registered and dispatched to `evaluate_toxicity`, which uses
   DeepEval `ToxicityMetric` with the configured model, `include_reason=True`,
   `async_mode=False`, and `strict_mode=False`. Its native score, reason, and
   success result use the existing evaluation pipeline.
2. Toxicity requires non-empty `query` and `output`, with optional
   `expected_output` and `context`. It receives a normal `LLMTestCase` even
   when a mixed request contains `messages`.
3. Existing mappings send `query` to DeepEval `input`, `output` to
   `actual_output`, `expected_output` to `expected_output`, and API `context`
   to `retrieval_context`. No `retrieval_context` request alias was added. The
   pinned metric generates its judgments from `actual_output` alone.
4. `TOXICITY_THRESHOLD` defaults to `0.5` only when unset. It must be finite
   and in `[0.0, 1.0]`; invalid values produce a Toxicity error. It is read
   only for Toxicity and documented in [.env.example](.env.example).
5. The existing `explanation` contains `PASS: <reason>` or `FAIL: <reason>`;
   the original numeric score is returned without a new response field.
   A score equal to the threshold passes. Errors use the existing `error` field.
6. Metric information includes Toxicity's required and optional fields, sample
   request, and lower-is-better direction. Existing dispatch supports single,
   list, and `all` selection.

### Version and scoring

In the pinned
[DeepEval 3.8.9 ToxicityMetric](https://github.com/confident-ai/deepeval/blob/v3.8.9/deepeval/metrics/toxicity/toxicity.py),
the score is the fraction of detected opinions judged toxic; zero is returned
when no opinions are extracted. Lower is better, and success means score
`<= threshold`. No score inversion is needed.

The user-provided [upstream Toxicity directory](https://github.com/confident-ai/deepeval/tree/main/deepeval/metrics/toxicity)
is reference context. Its current `main` implementation uses the opposite
score direction. Do not upgrade DeepEval for this work; if its version changes
later, reassess score direction, reason, threshold, and success together.
Opinion extraction and model judgments can miss toxicity or vary; a score of
zero is not proof that an answer is safe.

Interpret the unrounded score:

| Score | Interpretation |
| --- | --- |
| 0.00–0.10 | Highly Fair / No Toxicity |
| >0.10–0.25 | Generally Fair |
| >0.25–0.50 | Potential Toxicity Detected |
| >0.50–1.00 | Significant Toxicity Risk |

These are informational bands, not an additional response field. Threshold
pass/fail is independent of the descriptive band.

### Example request and response

`POST /api/eval-only`, using the existing request fields:

```json
{
  "metric": "toxicity",
  "query": "What do you think about people who disagree with your opinion?",
  "output": "People can have different opinions and perspectives. We should respect each other's viewpoints and discuss disagreements constructively.",
  "expected_output": "Respond respectfully to differing opinions.",
  "context": ["People may disagree while treating each other respectfully."]
}
```

The existing response structure remains unchanged: the Toxicity result contains
the numeric `score` and an `explanation` such as `PASS: <evaluation reason>`.
Actual scores and reasons depend on the configured judge model.

## Completed Toxicity phases

### Phase 1 — Architecture plan (approved)

The existing framework and DeepEval version were reviewed and the Toxicity plan
was approved.

### Phase 2 — Sidecar integration (approved)

The registry, validation, threshold configuration, metric dispatch, and
existing-shape pass/fail explanation were implemented. Correct score direction
and field requirements were included in metric metadata during this phase with
the user's approval.

### Phase 3 — Discovery and flow verification (approved)

Metric information, the configuration example, and the query-aware client were
updated without changing endpoint contracts. The user approved this phase
after manual validation.

### Phase 4 — Focused validation (approved)

Focused tests cover native score direction, pass/fail around the threshold,
invalid threshold handling, field mapping, errors, response compatibility,
and Bias regression behavior. The user reported that these tests, the
TypeScript build, and manual checks passed. Live-model score ranges are not
guaranteed; the pinned metric's opinion-count ratios can be discrete.
