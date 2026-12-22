# User Story to Tests

A React and Express application that generates structured test cases from manually entered or imported Jira user stories. The backend uses LangChain to route generation across approved Groq, OpenAI, and Anthropic models, with bounded retries, provider fallback, and live routing progress.

For the component map, request flows, API contracts, and security boundaries, see [workflow.md](workflow.md).

## Requirements

- Node.js `>=22.12.0` and npm.
- For legacy generation mode: a Groq API key and model.
- For LangChain routing: at least one enabled, approved model with its backend-only provider key and data-classification approval. Groq and OpenAI live smoke tests have passed in this implementation; Anthropic is currently disabled.
- For interactive Jira import: a Jira Cloud site URL and an Atlassian account email/API token. Jira credentials are entered at connection time; no account or token is needed in the frontend environment.

## Setup

Run commands from the repository root unless a step says otherwise.

1. Install dependencies:

   ```powershell
   npm install
   ```

2. Create the backend environment file by copying `.env.example` to `.env`:

   ```powershell
   Copy-Item .env.example .env
   ```

   Edit the root `.env` and replace placeholders. Configure backend provider credentials and the `JIRA_BASE_URL`. Do not add an interactive Jira API token to this file. The root `.env` is ignored by Git.

3. Set the frontend API URL in `frontend/.env`:

   ```dotenv
   VITE_API_BASE_URL=http://localhost:8090/api
   ```

   This URL is not a secret. Do not put Jira or Groq credentials in `frontend/.env`; Vite exposes frontend environment values to browser code.

4. For interactive Jira import, create an API token in Atlassian account settings and enter it in the app's **Connect JIRA** dialog. It is sent to the backend for authentication, kept in a short-lived in-memory session, and cleared from the browser input after the attempt. Do not save it in `.env`, frontend settings, browser storage, or source control.

   The following legacy Jira workflow still uses the operating-system credential store. Only if you need the legacy `POST /api/jira/connect` endpoint, run:

   ```powershell
   npm run setup:jira-token --workspace backend
   ```

   When prompted with `Jira API token (input hidden):`, type or paste the new token and press Enter. The input will not be displayed. A success message confirms storage in the operating system credential store (Windows Credential Manager on Windows). The credential entry uses service `user-story-to-tests` and account `jira-api-token`.

   Never put a token in a command argument, `.env`, frontend settings, chat, screenshots, or source control. If a token was exposed, revoke it in Atlassian and replace it.

## Run the Application

Start the backend and frontend together from the repository root:

```powershell
npm run dev
```

Open the Vite URL printed in the terminal, normally `http://localhost:5173`. The backend normally listens on `http://localhost:8090`; verify it at `http://localhost:8090/api/health`.

If either dev process has exited, start both again. After changing backend `.env` values or backend code, restart the backend. After changing `frontend/.env`, restart the frontend so Vite reloads its configuration.

## Use the App

### Connect Jira

1. Configure `JIRA_BASE_URL` in the root `.env` and restart the backend.
2. Select **Connect JIRA**, enter the Jira account email and API token, then select **Connect**. The app authenticates and creates a 30-minute temporary session.
3. Select an accessible Jira project, then select a story. Use **Load more stories** when another page is available.
4. The selected story fills Story Title, Summary, Acceptance Criteria, Description, and Additional Info. Title and Summary intentionally both use Jira's summary field. Acceptance Criteria is sourced from `JIRA_ACCEPTANCE_CRITERIA_FIELD_ID` when configured; without it, the field is left blank and must be completed manually.
5. Review and edit the imported values, then select **Generate Test Cases**. Existing required-field checks remain in force. Reset or **Disconnect** revokes the temporary session.

The accepted Jira site is backend-configured; the browser cannot supply a host. Set optional exact Jira field IDs in the backend environment when appropriate:

```dotenv
JIRA_ACCEPTANCE_CRITERIA_FIELD_ID=customfield_12345
JIRA_ADDITIONAL_INFO_FIELD_ID=customfield_12346
JIRA_STORY_ISSUE_TYPE_IDS=Story
```

Use the real field IDs and story issue-type names/IDs for your Jira project. The default story issue type is `Story`. Jira descriptions and custom fields are converted to bounded plain text; unsupported or oversized Jira document content returns a safe error rather than being silently truncated.

### Generate Test Cases

1. Enter **Story Title**, **Summary**, and **Acceptance Criteria**. All three are required.
2. Optionally add **Description** and **Additional Info**.
3. Select **Generate Test Cases**. Results appear in the output area; select a test-case ID to expand its details.
4. Select **Reset** to clear the form, results, messages, Jira selection/session, and expanded test cases. Reset can also cancel a pending generation in the browser; it cannot guarantee the provider stopped processing or charging for a request. It does not remove backend provider credentials or environment configuration.

The browser does not automatically retry generation. It shows safe messages for recognized backend errors and a generic message for unknown, legacy, non-JSON, or network errors; it does not display raw provider or transport errors. A failed generation keeps the story input for a manual retry.

After a routed generation completes, the result identifies the successful provider and model and indicates whether an alternative was used. Missing provider usage is shown as unavailable; older responses label their token counts as legacy reported usage. Errors may show a request ID for support and, for rate limits, a suggested retry delay.

## API and Validation

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Check backend availability. |
| `POST` | `/api/generate-tests` | Validate story input and request generated test cases. |
| `POST` | `/api/jira/connect` | Legacy OS-credential-store flow; fetch configured project issues. |
| `POST` | `/api/jira/sessions` | Verify interactive Jira credentials and create a temporary session. |
| `DELETE` | `/api/jira/sessions/current` | Revoke the session supplied in the Bearer header. |
| `GET` | `/api/jira/projects` | List accessible projects with bounded paging. |
| `POST` | `/api/jira/projects/:projectId/stories` | List project stories; send `{}` or `{"nextPageToken":"..."}`. |
| `GET` | `/api/jira/projects/:projectId/stories/:issueKey` | Fetch editable story fields and missing-field notices. |

### Interactive Jira authentication and story import

JB1-JB3 authentication, project discovery, story paging and selected-story mapping are implemented. The UI now provides login, project and story dropdowns, five-field autofill, missing-field notices and session Reset/disconnect. See the separate [backend](BACKEND_ARCHITECTURE_AND_IMPLEMENTATION_PLANNING.md) and [frontend](FRONTEND_ARCHITECTURE_AND_IMPLEMENTATION_PLANNING.md) plans.

Set `JIRA_BASE_URL` to the existing HTTPS Jira Cloud site (`https://your-company.atlassian.net`) and restart the backend. Interactive login uses the entered account email and Jira API token, not `JIRA_EMAIL`, `JIRA_PROJECT_KEY` or the OS-stored token. Do not supply a different site in the request. Only the current unscoped/basic Jira Cloud authentication arrangement is supported.

Postman sequence, using an approved test account. Use the `sessionId` returned by the first request as a temporary Bearer token:

1. `POST http://localhost:8090/api/jira/sessions`
   - Header: `Content-Type: application/json`
   - Raw JSON body: `{"email":"<account email>","apiToken":"<Jira API token>"}`
   - Expect **201**, with only `sessionId` and ISO `expiresAt`. The API token is not returned.
2. `GET http://localhost:8090/api/jira/projects?startAt=0&maxResults=50`
   - Header: `Authorization: Bearer <sessionId>`
   - Expect **200** with the account's accessible projects and `pagination`. Continue with the returned `nextStartAt` where present.
3. `POST http://localhost:8090/api/jira/projects/<projectId>/stories`
   - Headers: `Authorization: Bearer <sessionId>`, `Content-Type: application/json`
   - Raw JSON body: `{}` for the first page, or `{"nextPageToken":"<returned token>"}` for the next page.
   - Expect **200** with `stories`, `isLast`, and optional `nextPageToken`.
4. `GET http://localhost:8090/api/jira/projects/<projectId>/stories/<issueKey>`
   - Header: `Authorization: Bearer <sessionId>`
   - Expect **200** with the story's five form fields and a `missingFields` array.
5. `DELETE http://localhost:8090/api/jira/sessions/current`
   - Header: `Authorization: Bearer <sessionId>`
   - Expect **204**. Repeating the request should return **401**.
6. Submit invalid email/empty token. Expect **400** `JIRA_INVALID_REQUEST`. Incorrect credentials normally produce **401** `JIRA_AUTH_FAILED`; neither errors nor logs expose credentials.

Sessions last 30 minutes without renewal and are held only in bounded backend memory (maximum 100 sessions; maximum 10 concurrent authentications). Expired sessions are discarded on lookup and periodic cleanup. Restart invalidates them; revoke cancels work associated with that session. JavaScript cannot guarantee memory wiping. There is no account fallback or automatic Jira retry.

Interactive errors include safe `error`, `code` and `requestId`; rate limits may include `retryAfterSeconds` and `Retry-After` capped at 300 seconds. Timeout is 10 seconds. Malformed/oversized session JSON (8 KiB limit) returns 400. Responses use `Cache-Control: no-store`; sanitized events report only operation, request ID, status, outcome and duration. Legacy connect retains its success shape and 502 error envelope, but unknown errors are now sanitized instead of returning raw upstream messages.

Do not export credentials/session IDs in Postman collections, save them in browser storage, or paste them into chat/screenshots. This is a trusted local/single-instance capability session, not application-user authentication. Before external exposure, add appropriate access controls, TLS, ingress rate limits and operational monitoring. No database is introduced.

Run TypeScript checks for both workspaces with:

```powershell
npm run typecheck
```

Run backend regression tests with:

```powershell
npm test --workspace backend
```

Run frontend contract tests with:

```powershell
npm test --workspace frontend
```

Check the compiled backend and provider-package loading with:

```powershell
npm run build --workspace backend
npm run test:startup --workspace backend
```

For the local mocked backend integration and rollback check, build first and run:

```powershell
npm run build --workspace backend
npm run test:integration --workspace backend
```

### Model routing

The backend includes LangChain adapters for Groq, OpenAI and Anthropic. With `LLM_ROUTING_ENABLED=false` (the default), generation uses the existing Groq client. When `true`, it routes to configured approved models and may switch providers after an eligible failure. The flag is selected at backend startup; restart after changing it. To roll back, set it to `false` and restart. Failed LangChain calls are not automatically repeated through the legacy client.

#### Current implementation

The routing policy is backend-owned; the browser never chooses a provider/model and never receives provider keys.

1. The backend validates the story and builds the prompt.
2. It estimates prompt size and classifies a task as **simple** when the estimate is at most 2,000 tokens and acceptance criteria contain at most five non-empty lines; otherwise the task is **complex**.
3. It filters the configured model registry by enabled/approved status, available credentials, allowed data classification, task tier, cost rank and context fit. Candidates are ordered by configured priority.
4. It makes at most three provider calls within a 45-second request deadline and a 15-second per-attempt timeout. Eligible rate limits, timeouts, availability/context failures, and invalid output can move to another eligible model. Refusals and invalid requests stop without trying another provider.
5. It returns validated test cases and the actual successful provider/model, fallback information, attempt count and whether usage was reported. It does not silently truncate the story or return partial results.

The input/context estimate is a conservative byte-based approximation with message overhead and a 20% margin, not a provider tokenizer. Configure context/input/output limits from verified model documentation and calibrate with approved synthetic requests.

To enable routing, set `LLM_ROUTING_ENABLED=true`, set `LLM_DATA_CLASSIFICATION` to the classification approved for your data, configure at least one approved entry in `LLM_MODELS`, and provide its backend-only API key. Keep every model disabled or unapproved until the provider, data transfer, model limits and cost are approved. Restart the backend after configuration changes. The example configuration below keeps OpenAI and Anthropic disabled; in this environment the live smoke tests passed for Groq and OpenAI, while Anthropic remains disabled.

Generation responses preserve the existing `cases`, `model`, `promptTokens`, and `completionTokens` fields. In routed mode, additive `routing` metadata reports the actual provider/model, task complexity, fallback status/reason, attempt count and `usageAvailable`. If usage is missing, compatibility token values may be zero; the UI labels this as unavailable, not measured zero usage.

#### Verification and rollout status

The interactive Jira and LangChain implementation was verified with **69 backend tests**, **29 frontend tests**, workspace typecheck, backend and frontend production builds, **3 compiled-startup tests**, and **2 compiled integration/rollback tests**. The browser flow was also exercised with mocked Jira and model responses; no real Jira credentials were used for that check. Live synthetic provider smoke results: **Groq passed (usage reported)**, **OpenAI passed (usage reported)**, **Anthropic disabled**. These checks do not constitute production deployment approval; no production rollout has been performed.

#### Live routing progress

In routing mode, the existing `POST /api/generate-tests` accepts `Accept: text/event-stream` with the same JSON story payload and `Content-Type: application/json`. Without that Accept header, the existing JSON response is unchanged. With routing disabled, the endpoint still returns legacy JSON, not live events.

The stream sends `progress` events with a request ID, configured provider/model, task `complexity` and attempt number. `type:selected` identifies the first eligible model; `type:switching` includes the previous provider/model and a safe reason; `type:retrying` identifies a same-model retry, not a fallback. Events are emitted immediately before the corresponding attempt, after policy/context checks. A skipped model is not a failed attempt. No story text, keys or raw provider errors are sent in progress events.

Exactly one terminal `result` event contains the existing success payload, or an `error` event contains safe `error`, `code`, `requestId` and HTTP-equivalent `status`. Once streaming starts, HTTP status stays 200; clients must handle the terminal error rather than treating 200 as generation success. Validation/policy errors before streaming still return non-2xx JSON. An incomplete stream is not success and must not automatically retry. Streams send keep-alive comments; deployments must disable proxy buffering and allow the generation deadline. Disconnecting cancels the request and prevents later attempts.

The frontend requests live progress in the same cancellable POST and shows the latest server-confirmed selection or switching message while generating, plus a short "LangChain model routing" history. History remains with the outcome and clears on Reset or a new submission. It does not predict the selected model or automatically reconnect/retry if the stream fails. Legacy JSON responses still work without invented progress. Postman's event-stream view can check the backend independently.

The optional backend-only policy settings are:

| Variable | Meaning |
| --- | --- |
| `LLM_MODELS` | JSON array of model policy entries. Defaults to `[]`. |
| `LLM_DATA_CLASSIFICATION` | Operator-chosen `public`, `internal`, or `confidential`; required when routing is enabled. |
| `LLM_MAX_INPUT_BYTES` | Maximum combined story field size in UTF-8 bytes in routing mode; default `50000`. |
| `LLM_MAX_BODY_BYTES` | HTTP JSON body limit in bytes in routing mode; default `10485760` (10 MiB). |
| `LLM_MAX_COST_RANK` | Maximum operator-defined relative cost rank; default `3`. This is not a monetary cost limit. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | Backend-only credentials, required when routing and their model entries are enabled. |

These settings are validated at startup; model eligibility, context and configurable input/body limits apply only in routing mode. The legacy Express JSON limit remains 10 MiB. Do not put credentials in `LLM_MODELS` or any `VITE_*` setting.

Each model entry specifies `id`, `provider`, `modelId`, `enabled`, `approved`, `approvedDataClassifications`, `tiers`, `contextWindowTokens`, optional `maxInputTokens`, `maxOutputTokens`, `costRank`, and `priority`. `tiers` contains `simple`, `complex`, or both; lower priority numbers are tried first. If a Groq entry omits `modelId`, it uses the existing `groq_MODEL`; `groq_API_KEY` and `groq_API_BASE` remain unchanged. Set `approved` and the allowed data classifications only after the provider is approved for the data.

The following is an illustrative JSON array, not an instruction to enable external providers. To use it as `LLM_MODELS` in `.env`, serialize it onto one line. The Groq entry assumes `groq_MODEL=openai/gpt-oss-120b`; if it differs, replace the limits with those of the configured model. OpenAI and Anthropic remain disabled and unapproved in this example. Enable and approve them only after obtaining provider keys and explicit data-transfer authorization.

```json
[
  {"id":"groq-main","provider":"groq","enabled":true,"approved":true,"approvedDataClassifications":["internal"],"tiers":["simple","complex"],"contextWindowTokens":131072,"maxOutputTokens":4096,"costRank":1,"priority":1},
  {"id":"openai-main","provider":"openai","modelId":"gpt-5.4-mini","enabled":false,"approved":false,"approvedDataClassifications":["internal"],"tiers":["simple","complex"],"contextWindowTokens":400000,"maxInputTokens":272000,"maxOutputTokens":4096,"costRank":2,"priority":2},
  {"id":"anthropic-main","provider":"anthropic","modelId":"claude-sonnet-4-6","enabled":false,"approved":false,"approvedDataClassifications":["internal"],"tiers":["simple","complex"],"contextWindowTokens":1000000,"maxOutputTokens":4096,"costRank":3,"priority":3}
]
```

The 4,096-token output values are example reserves, not provider maximums. Verify model availability, supported limits, pricing, and organizational approval before configuring them. The context figures above were checked against [Groq](https://console.groq.com/docs/model/openai/gpt-oss-120b), [OpenAI](https://developers.openai.com/api/docs/models/gpt-5.4-mini), and [Anthropic](https://platform.claude.com/docs/en/models/sonnet-4-6/overview); account-specific limits can differ. The code validates internal consistency, not live provider capabilities.

The routing foundation estimates input as UTF-8 bytes plus fixed message overhead, then reserves output and a 20% context margin. This is a conservative provisional estimate, not a guarantee or provider-tokenizer measurement; calibrate it using approved synthetic provider calls before enabling routing.

For the Groq LangChain path, `groq_API_BASE` must be an HTTP(S) URL ending in `/openai/v1`, with no credentials, query, or fragment. The adapter removes that suffix before giving the base URL to the Groq SDK, which adds the same API path itself. Invalid or incompatible base URLs prevent startup when Groq is enabled in routing mode; the legacy client remains available with the flag disabled. A successful routed response adds `routing` metadata, including the actual provider, model, attempt count, fallback reason and `usageAvailable`; compatibility token values are zero when usage is not reported.

Routing uses a maximum of three provider calls, a 45-second overall deadline and a 15-second per-attempt timeout. Eligible rate limits, unavailable models, timeouts, context errors and invalid model output can trigger a switch. A provider refusal or invalid request is not bypassed. The backend never silently truncates a story. A successful fallback can incur charges with more than one provider, including a failed attempt. Input-size and context failures return safe error codes and a request ID in routing mode.

Routing emits sanitized structured attempt, fallback and request events; it does not log prompts, outputs, keys or provider bodies. In-process aggregate counters and duration/token totals reset at restart and are not a durable monitoring system. Configure an approved log collector, retention policy, alert thresholds and an operational owner before production; do not enable external content tracing without approval.

To check which enabled providers have an eligible model for a synthetic story without calling them:

```powershell
npm run smoke:providers --workspace backend
```

After confirming data-transfer approval, pricing and credentials for **each** enabled provider, run one live synthetic generation per eligible provider:

```powershell
npm run smoke:providers --workspace backend -- --run --confirm-cost
```

The live command may incur charges. It does not force provider outages, test fallback or send Jira content. Disabled providers are reported separately; an enabled provider without an eligible approved model is reported as blocked. Do not treat a blocked smoke test as production approval.

For a Groq-and-OpenAI deployment, set `enabled:false` and `approved:false` on every Anthropic entry in the root `.env`'s `LLM_MODELS` array. No Anthropic key is required while its entries are disabled. Keep the adapter and mocked tests for optional future use. Run the no-call eligibility check first; expect Groq and OpenAI to be eligible and Anthropic to be disabled. Then, if approved, rerun the live command and require both enabled providers to pass. Restart the backend after changing its configuration. Disabling Anthropic prevents calls to it; it does not turn a failed provider call into a successful test.

In routing mode, errors retain the `error` field and include a `requestId` and `code`: `INVALID_REQUEST` (400), `ROUTING_NOT_ALLOWED` (403), `CONTEXT_LIMIT` (413), `CONTENT_REFUSED` (422), `RATE_LIMITED` (429), `INVALID_MODEL_OUTPUT` (502), `PROVIDERS_UNAVAILABLE` (503), `GENERATION_TIMEOUT` (504), or `INTERNAL_ERROR` (500). Share only the request ID with support; never share credentials or story content.

### Rollout and monitoring checklist

1. Before enabling routing, confirm provider and data-transfer approval, actual model limits and pricing, backend-only credentials, and successful synthetic smoke results for every enabled provider. Configure an operational owner, approved log retention and alerts. The application has no user authentication; add appropriate access controls, TLS, inbound rate limits and network restrictions before exposing it beyond a trusted environment.
2. Roll out gradually and review sanitized `generation`, `attempt` and `fallback` events for failures, 429s, fallback reasons and latency. Aggregate counters are process-local, reset at restart and are not exposed as a durable monitoring endpoint. Establish thresholds from the deployment's baseline; do not log story content or secrets.
3. Use current provider billing and approved prices to assess spend, including unsuccessful attempts. Reported token counts cover the successful call only; missing usage or failed-attempt usage means total cost is unknown. `LLM_MAX_COST_RANK` is not a spending cap.
4. To roll back, drain traffic where possible, set `LLM_ROUTING_ENABLED=false` and restart the backend. In-flight requests can fail or already incur charges; they are not automatically replayed through the legacy client. Verify health and, if approved, run a synthetic legacy generation before restoring traffic.

## Troubleshooting

- **Interactive Jira login fails:** Confirm `JIRA_BASE_URL` is the correct HTTPS `*.atlassian.net` site and that the email and API token belong to the same Atlassian account. Interactive login does not use `JIRA_EMAIL`, `JIRA_PROJECT_KEY`, or the OS-stored legacy token.
- **The legacy `/api/jira/connect` endpoint says the token is not stored:** Run `npm run setup:jira-token --workspace backend` in an interactive terminal and confirm the success message.
- **A Jira project or story is missing:** Confirm the signed-in account has access to that project. Check the configured story issue type and `JIRA_ACCEPTANCE_CRITERIA_FIELD_ID` / `JIRA_ADDITIONAL_INFO_FIELD_ID` mappings. `JIRA_PROJECT_KEY` applies only to the legacy connect endpoint.
- **Jira returns 401 or 403:** Reconnect with the correct account email and token, then verify the account has access to the selected project.
- **The legacy endpoint returns 400 or no issues:** Check `JIRA_PROJECT_KEY` in the root `.env`; use a valid Jira project key or exact project name and confirm visible issues exist.
- **Jira returns 410 Gone:** The backend should use Jira’s current `/rest/api/3/search/jql` endpoint. Restart the backend after updating the code.
- **Frontend cannot reach the backend:** Confirm the backend is running on port `8090` and `frontend/.env` points to `http://localhost:8090/api`.
- **Groq generation fails:** Verify `groq_API_KEY`, `groq_API_BASE`, and `groq_MODEL` in the root `.env`. Provider error bodies and story content are not logged.

## Security Notes

- Keep the root `.env` local. The repository `.gitignore` excludes environment files.
- Legacy Jira tokens are stored in the OS credential store. Interactive tokens stay only in temporary backend sessions and never overwrite that shared credential.
- Frontend variables are public to browser users. Only non-secret configuration such as the API base URL belongs in `frontend/.env`.
- Revoke and replace credentials that have been exposed. Do not paste API tokens into support requests or commit them to the repository.