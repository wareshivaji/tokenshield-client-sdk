# Testing any AI gateway with TokenShield Lab

TokenShield Lab started as a test bench for the TokenShield gateway. This page
describes how it also tests other gateways — LiteLLM, OpenRouter, TrueFoundry,
Bifrost, Portkey and any OpenAI-compatible gateway — so a company can run the
same tests against every gateway in a proof of concept and compare the results.

Part 1 is what each gateway's docs say (read 2026-12-31). Part 2 is the design
and the contract between the engine and the web app. Part 3 is for the person
running the comparison: how to set each gateway up so the test is fair, and how
to read the results.

---

## Part 1 — What each gateway's docs say

"Unconfirmed" means the docs did not show it; check it with one live call before
relying on it.

### TokenShield (ours)

Unchanged. Base URL is the gateway host; paths `/v1/chat/completions`,
`/v1/responses`, `/v1/messages`, `/v1/models`, `/v1/mcp*`. Key as
`Authorization: Bearer` (Anthropic clients: `x-api-key`). Guardrail block:
`code: guardrail_violation` with `guardrailName`, `guardrailType`, `violations`.
Session header `X-Session-Id`. Only TokenShield has workload identity sign-in,
the usage-record lookup, the gateway metrics page and the MCP endpoints the lab
tests today.

### LiteLLM Proxy (self-hosted)

- **Base URL:** `http://localhost:4000` (examples; port not stated as default).
  OpenAI and Anthropic SDK examples use the base with no `/v1`.
- **Key:** `Authorization: Bearer sk-...` (master or virtual key). `/v1/messages`
  examples use `x-api-key`.
- **Paths:** `/v1/chat/completions`, `/v1/responses`, `/v1/messages`, `/v1/models`
  (`/chat/completions` and `/models` also work).
- **Models:** the `model_name` from the proxy's `config.yaml`.
- **Guardrails:** configured in `config.yaml` (`guardrails:` list, modes
  `pre_call`, `post_call`, `during_call`, `logging_only`, `default_on: true` to
  run on every request). Per request: body field `"guardrails": ["name"]`.
  **Block:** status 400 (the docs' example shows `code: "400"`); `error.message`
  is an **object**, e.g. `{"error": "Violated guardrail policy", ...}`, with
  `type: "None"`. A streamed post-call block can arrive as 200 + an error frame.
  Response header `x-litellm-applied-guardrails`.
- **Errors:** `{"error": {"message", "type", "param", "code"}}`, code is a string.
  Bad key 401 (`token_not_found_in_db`, `expired_key`). Rate limit 429
  (`throttling_error`, `retry-after`). **Budget 422** (`budget_exceeded`;
  configurable to 429).
- **Response headers worth showing:** `x-litellm-call-id`,
  `x-litellm-response-cost`, `x-litellm-model-group`, `x-litellm-model-id`,
  `x-litellm-response-duration-ms`, `x-litellm-overhead-duration-ms`,
  `x-litellm-attempted-retries`, `x-litellm-attempted-fallbacks`,
  `x-litellm-applied-guardrails`, `x-litellm-key-spend`, `x-ratelimit-*`.
- **Session:** `x-litellm-session-id` (or `x-litellm-trace-id`); tags
  `x-litellm-tags`.
- **MCP:** yes, `/mcp/` (not tested by the lab yet).
- Sources: docs.litellm.ai/docs/simple_proxy, /proxy/virtual_keys,
  /proxy/guardrails/quick_start, /response_api, /anthropic_unified,
  /proxy/response_headers, /proxy/error_reference, /proxy/request_headers.

### OpenRouter (hosted)

- **Base URL:** `https://openrouter.ai/api` (the docs' `api_base` is
  `https://openrouter.ai/api/v1`).
- **Key:** `Authorization: Bearer <key>`; Anthropic clients may use `x-api-key`.
  Optional app headers: `HTTP-Referer`, `X-OpenRouter-Title` (`X-Title`
  accepted).
- **Paths:** `/api/v1/chat/completions`, `/api/v1/responses` (stateless only:
  `store: true` or `previous_response_id` → 400), `/api/v1/messages`,
  `/api/v1/models`.
- **Models:** `org/model`, e.g. `openai/gpt-4o-mini`; suffixes `:nitro`,
  `:floor`.
- **Streams:** comment lines `: OPENROUTER PROCESSING` (must be skipped); usage
  in the last chunk before `[DONE]`; a mid-stream error is a chunk with a
  top-level `error` and HTTP 200.
- **Refusals:** no configurable guardrails in the request. Moderation and its
  own guardrail blocks are **403** with `error.metadata` (`reasons`,
  `flagged_input`, `provider_name`, `model_slug`); example message "Request
  blocked: prompt injection patterns detected".
- **Errors:** `{"error": {"code": <number>, "message", "metadata"?}}`, status =
  code. 401 bad key, **402 no credits**, 403 forbidden/moderation, 408, 429
  (`Retry-After`), 502, 503.
- **Cost:** `usage.cost` and `usage.cost_details` in the body (always on).
  Response header `X-Generation-Id`.
- **Session:** none documented (`user` field only).
- Sources: openrouter.ai/docs/api-reference/overview, /authentication, /errors,
  /api_reference/responses/overview.md, /use-cases/usage-accounting,
  /api_reference/streaming.md.

### TrueFoundry AI Gateway (hosted or self-hosted)

- **Base URL:** `https://gateway.truefoundry.ai` (SaaS); self-hosted shows its
  own in the Playground code tab.
- **Key:** `Authorization: Bearer <token>` (personal or virtual account token).
- **Paths:** `/chat/completions`, `/responses`, `/v1/messages`, `/models`
  (note: **no `/v1`** on the OpenAI paths; `/models` unconfirmed).
- **Models:** `provider-account/model`, e.g. `openai-main/gpt-4o-mini`.
- **Guardrails:** configured in the TrueFoundry UI (policies). Per request:
  header `X-TFY-GUARDRAILS: {"llm_input_guardrails":[...],"llm_output_guardrails":[...]}`.
  **Output guardrails do not run when `stream: true`.**
  **Block:** status 400, `type: "guardrail_checks_failed"`, `error_origin_level`
  `guardrails_input` / `guardrails_output`, message "Input Guardrail checks
  failed for integrations: [...]" (full verbatim body unconfirmed).
- **Errors:** `{"status":"failure","message","error":{"message","type","code"},"error_origin_level"}`.
  401 bad key, 403 model not allowed, 429 rate limit (`RateLimitError`),
  **429 budget** (`BudgetLimitError`, `x-should-retry: false`). On `/v1/messages`
  errors use the Anthropic shape.
- **Response headers worth showing:** `x-tfy-applied-rules`, `server-timing`,
  `x-should-retry`, `x-ratelimit-*`.
- **Session/metadata:** `X-TFY-METADATA` (JSON).
- Sources: truefoundry.com/docs/ai-gateway/quick-start.md,
  chat-completions-overview.md, guardrails-overview.md, gateway-error-codes.md,
  budget-limiting.md, gateway-access-control.md.

### Bifrost by Maxim (self-hosted, open source)

- **Base URL:** `http://localhost:8080` (`npx -y @maximhq/bifrost` or
  `docker run -p 8080:8080 maximhq/bifrost`).
- **Key:** none by default (docs conflict on new installs). Virtual key header
  `x-bf-vk: sk-bf-...`; `Authorization: Bearer` works only when inference auth is
  off.
- **Paths:** `/v1/chat/completions`, `/v1/responses`, `/v1/models`; Anthropic
  drop-in at base `/anthropic` (so `/anthropic/v1/messages`, unconfirmed
  literally).
- **Models:** `provider/model`, e.g. `openai/gpt-4o-mini` (bare names resolve
  through its catalog).
- **Guardrails:** Enterprise only. Per request `x-bf-guardrail-ids`.
  **Block:** status 400, top-level `type: "guardrail_intervention"`,
  `error.type: "guardrail_intervention"`, `error.message` names the rule.
- **Errors:** `{"type", "status_code", "error": {"message"}}`. 401
  `virtual_key_required`, 403 `access_blocked` / `model_blocked`, 429
  `rate_limited`, **402 `budget_exceeded`**.
- **Metadata headers:** `x-bf-lh-<name>` (stored in its logs), `x-request-id`.
- **MCP:** yes, `POST /mcp` (not tested by the lab yet).
- Sources: docs.getbifrost.ai quickstart/gateway/setting-up.md,
  features/drop-in-replacement.md, features/governance/virtual-keys.md,
  enterprise/guardrails.md, quickstart/gateway/streaming.md,
  features/observability/default.md, github.com/maximhq/bifrost.

### Portkey (hosted or self-hosted)

- **Base URL:** `https://api.portkey.ai` (hosted); `http://localhost:8787`
  (`npx @portkey-ai/gateway`).
- **Key:** `x-portkey-api-key: <key>` (required on hosted). Provider: model
  string `@provider-slug/model` (JSON requests), or header
  `x-portkey-provider: @slug` (+ `Authorization` with the provider key), or
  `x-portkey-config`. `x-portkey-virtual-key` is legacy.
- **Paths:** `/v1/chat/completions`, `/v1/responses`, `/v1/messages`,
  `/v1/models`.
- **Guardrails:** attached through a config (`input_guardrails` /
  `output_guardrails`). **Status 446 = denied, 246 = failed but processed**
  (with `deny: false`). Body on 446/246 unconfirmed; `hook_results` describes the
  checks.
- **Errors:** 408 timeout, **412 budget exhausted**, 429 rate limited, 446
  guardrail denied. Error body shape unconfirmed; Portkey's own errors start
  with "Portkey Error".
- **Session/trace:** `x-portkey-trace-id`, `x-portkey-metadata` (JSON).
- Sources: portkey.ai/docs/api-reference/inference-api/headers,
  /inference-api/error-codes.md, /product/guardrails,
  /product/ai-gateway/responses-api.md, /messages-api.md,
  github.com/Portkey-AI/gateway.

### Any OpenAI-compatible gateway

Kong AI Gateway, Cloudflare AI Gateway, Helicone and others that accept the
OpenAI request format: base URL + `Authorization: Bearer`, paths
`/v1/chat/completions`, `/v1/responses`, `/v1/models`. No assumptions about
guardrails; a block shows as the gateway's own error until it is mapped.

---

## Part 2 — Design

### Principles

1. **Nothing changes for TokenShield.** Every existing profile is kind
   `tokenshield`, and with that kind every request, header, verdict and page
   behaves exactly as before.
2. **One catalog, in the engine.** Each gateway kind is a plain description in
   `engine/gateways.py`, served to the web app. The web app never hard-codes a
   gateway fact.
3. **Raw by default.** The lab still sends exactly the body you see. The SDK
   option is an addition, not a replacement.
4. **Say what is not supported.** A feature a gateway lacks is shown as "not
   available for <gateway>", never as a failure.
5. **No real calls in tests, no writes to any database.**

### The gateway kind (engine → `GET /api/gateway-kinds`)

```jsonc
{
  "id": "litellm",                       // tokenshield | litellm | openrouter | truefoundry | bifrost | portkey | openai-compatible
  "label": "LiteLLM Proxy",
  "description": "Open-source proxy you run yourself, with one OpenAI-style API for many providers.",
  "docsUrl": "https://docs.litellm.ai/docs/simple_proxy",
  "defaultBaseUrl": "http://localhost:4000",   // null when there is no single default
  "baseUrlHint": "Where your LiteLLM proxy runs",
  "keyHeader": "bearer",                 // how the key goes on OpenAI-format calls: bearer | x-portkey-api-key | x-bf-vk | none
  "messagesKeyHeader": "x-api-key",      // on Anthropic Messages calls
  "paths": {                             // surface id -> path appended to the base URL
    "chat.completions": "/v1/chat/completions",
    "responses": "/v1/responses",
    "messages": "/v1/messages",
    "models": "/v1/models"
  },
  "surfaces": ["chat.completions", "responses", "messages"],
  "capabilities": {
    "wif": false, "usageLookup": false, "gatewayMetrics": false, "mcp": false
  },
  "sessionHeader": "x-litellm-session-id",   // where the Playground conversation id goes; null = not sent
  "modelHint": "The model_name from your config.yaml",
  "extraHeaders": [                      // optional, non-secret headers the user may set on the gateway
    {"name": "x-litellm-tags", "hint": "Comma-separated tags for spend tracking"}
  ],
  "responseHeaders": ["x-litellm-call-id", "x-litellm-response-cost", "..."],
  "guardrailNote": "Set default_on: true on the guardrail in config.yaml so every request is checked"
}
```

The SDK base URLs come from `paths`, so there is one source: the OpenAI SDK base
is the chat path minus `/chat/completions`, appended to the base URL; the
Anthropic SDK base is the messages path minus `/v1/messages`.

The endpoint answers a list of these. The web app also reads `{"kinds": [...]}`,
drops an entry with no `id` or `label`, and fills missing fields with safe
defaults (`packages/client/src/gateways.ts`, `readGatewayKinds`). An engine
without the endpoint leaves the list empty, and every profile then behaves as
TokenShield. `description` (one line on what the gateway is) is shown under
each name in Connect's Gateway type list; an older engine without it makes the
list show `baseUrlHint` instead.

### A gateway profile gets a kind

- `.env.local`: `TSLAB_PROFILE_<ID>=Label|https://host|kind` — the third part
  is optional and defaults to `tokenshield`, so every existing line still works.
- Optional non-secret headers: `TSLAB_HEADERS_<ID>=Name: value; Name2: value`.
- `POST /api/targets/profiles` accepts `kind` (must be a known id) and
  `headers` (object of name → value; names must be in the kind's `extraHeaders`
  or start with `x-`; never `authorization`, `x-api-key` or the kind's key
  header — keys go in credentials).
- `GET /api/config` profiles carry `kind` and `headerNames` (names only; values
  are never sent back).
- The web app sends `kind` only for a type other than TokenShield, and `headers`
  only when one was typed, so adding a TokenShield gateway sends exactly what it
  did before.

### What the engine does with the kind

| Area | Behaviour for a non-TokenShield kind |
|---|---|
| Path | The kind's path for the surface. A surface the kind lacks → 400 "Not available for <label>" before anything is sent; in a scenario run it becomes a `notAvailable` row instead (outcome inconclusive, `exchangeId` null, `totalMs` 0). |
| Key | The kind's key header for that surface, unless the request names a scheme explicitly. New schemes: `x-portkey-api-key`, `x-bf-vk`. The web app leaves `scheme` out of every request to a non-TokenShield profile (the target bar shows that kind's key header instead of the Bearer / x-api-key switch), and always sends it for TokenShield, as before. |
| Extra headers | The profile's headers are added; headers the caller sends win. |
| Session id | `/api/exchange` `sessionId` goes in the kind's `sessionHeader` (TokenShield keeps `X-Session-Id`). TrueFoundry: `X-TFY-METADATA: {"session_id": "<id>"}`. None for OpenRouter. |
| Verdict | `classify()` learns each kind's block and budget shapes (below). The verdict gains `gatewayKind`. |
| Gateway facts | Response headers listed in `responseHeaders`, plus OpenRouter `usage.cost`, are returned as `gatewayFacts` on the exchange, for the exchange log. |
| Workload identity | Only with `tokenshield`. Using a WIF credential on another kind → 400 explaining why, before any token is made. |
| Usage lookup, metrics, MCP pages | Only with `tokenshield`. Other kinds answer "not available for <label>". |
| Preflight | Reachable, key accepted (GET the kind's models path), models listed. TokenShield-only checks are listed as "not checked for <label>". |
| Model list | The kind's models path; the OpenAI list shape `{"data":[{"id"}]}`. |
| Refusal | 400 `{"error": "<plain sentence>", "code": "not_available_for_gateway"}`. The web app shows `error` and branches on `code`: a plain "not available" note, not a failure. |
| Secrets | `x-portkey-api-key`, `x-portkey-virtual-key`, `x-portkey-config` (it can carry provider keys) and `x-bf-vk` are credential headers: masked in every record, like `authorization`. The client's `redact.ts` and `engine/redact.py` list the same headers. |

Block and budget recognition, by kind (verdict `guardrail` with stage when
known; `budget` for spend caps):

| Kind | Guardrail block | Budget / credits |
|---|---|---|
| litellm | 400 whose `error.message` (string or object) mentions "guardrail"; streamed error frame | 422 `budget_exceeded` (or 429 with that type) |
| openrouter | 403 with `error.metadata.reasons` / `flagged_input`, or message "Request blocked" → guardrail, detail "OpenRouter moderation" | 402 |
| truefoundry | `type` `guardrail_checks_failed`; stage from `error_origin_level` | 429 `BudgetLimitError` |
| bifrost | `type` / `error.type` `guardrail_intervention` | 402 `budget_exceeded` |
| portkey | status 446 → guardrail (denied); 246 → ok with a "guardrail flagged" note | 412 |

### Playground: "Send with"

`POST /api/exchange` accepts `client`: `raw` (default, today's path) |
`openai-python` | `openai-node` | `anthropic-python` | `anthropic-node`.
Anything but `raw` runs the same runner SDK compare uses for that one client and
returns the same exchange shape, plus `client` and `clientVersion`. The OpenAI
clients are offered for Chat Completions and Responses, the Anthropic clients
for Messages, and only when installed (`installed_sdk_versions()`).

The web app reads "installed" from `/api/config` `sdkVersions`: `openai-python`
and `anthropic-python` by those names, `openai-node` as `openai-sdk` and
`anthropic-node` as `anthropic-sdk`. An engine that reports no versions gets
Raw HTTP only. The web app sends `client` only when it is not `raw`, so a raw
send is byte-for-byte today's request, and shows "Sent with <client> <version>"
on the result. It works with the Conversation option: the body is built the
same way and `sessionId` is sent as before.

Every SDK runner (Python SDKs, Node probe, frameworks, curl, Go) takes the
kind-aware base URL and a `headers` object of default headers (the key header
when it is not bearer / x-api-key, plus the profile's extra headers).

The Node probe job (`packages/probe/src/probe.ts`) carries two fields for this
besides the unchanged `baseUrl`:

- `sdkBaseUrl`: the exact baseURL for the SDK client, already kind-aware
  (`https://gw/v1` for OpenAI; `https://gw` or `https://gw/anthropic` for
  Anthropic; `https://gateway.truefoundry.ai`, no `/v1`, for TrueFoundry's
  OpenAI paths). Used verbatim. Without it the old rule applies: `baseUrl + "/v1"`
  for the OpenAI SDK, `baseUrl` for the Anthropic SDK (`sdkBaseUrlFor` in
  `packages/client/src/adapters.ts`).
- `headers`: passed to both SDK clients as default headers. `{}` or absent
  changes nothing; anything but an object of string values is refused before a
  call is made.

Old jobs without either field run exactly as before.

### POC compare: the same tests on several gateways

`POST /api/scenarios/run` already runs targets × models × scenarios. A target
may now carry its own `model` (gateways name models differently). When every
target has a `model`, the run is target × scenario with each target's model, and
`models` is ignored. Rows already name their target; they also carry
`gatewayKind`.

The Scenarios page gets a **Compare gateways** mode: up to 6 rows of
gateway + credential + model, run any suite, and see a grid with one column per
gateway and a summary row (caught, leaked, blocked badly, not tested, provider
refused; median time). **Export POC report** writes the per-gateway summary,
the gateway kinds, the suite, the test value and the date as JSON, Markdown and
CSV. The "Provider contract" suite is the compatibility check; the guardrail
suites are the safety check.

The web app builds the targets in `packages/client/src/gateways.ts`
(`buildCompareTargets`). Each target's `label` is unique (the same gateway twice
gets its model, then its credential, added), because result rows are matched to
columns by label. A row that cannot run (no gateway, no credential, no model, or
a workload identity on another kind) is left out before anything is sent, and
the page says how many rows are ready.

The export is built by the engine from its own last report, so there is one
source of truth:

```jsonc
// POST /api/scenarios/export — no body, or any other format, works as before
{ "format": "poc" }

// answer
{
  "jsonPath": "…/out/….json", "mdPath": "…/out/….md", "csvPath": "…/out/….csv",
  "summary": [{
    "label": "LiteLLM local", "kind": "litellm", "kindLabel": "LiteLLM Proxy",
    "model": "gpt-4o-mini",
    "caught": 30, "leaked": 4, "blockedBadly": 1, "notTested": 2,
    "providerRefused": 1, "medianMs": 912
  }]
}
```

The grid's summary row is worked out in the browser from the same rows, with
the same field names and counting rules (`summariseGatewayColumn`): caught =
passed; leaked = failed and not blocked badly; blocked badly = a hidden-value
test that failed on a guardrail verdict; not tested = couldn't tell or no
answer; provider refused = refused before the guardrail was asked; median of
the rows' total times, leaving out `notAvailable` rows (nothing was timed).
Known-bug and not-built-yet rows are in none of the counts.
The page shows every `...Path` field the answer has.

### What a fair POC needs (for the user guide)

- Configure the **same** guardrails on every gateway (for example PII: email,
  SSN, card, phone) and turn them on for every request: LiteLLM
  `default_on: true`; TrueFoundry a policy or `X-TFY-GUARDRAILS`; Bifrost
  `x-bf-guardrail-ids` (Enterprise); Portkey a config with `deny: true`;
  OpenRouter has only its own moderation.
- Use the same underlying model on each, named the gateway's way.
- Note what a gateway does not check on streams (TrueFoundry skips output
  guardrails on streams; LiteLLM masks only non-streaming).

---

## Part 3 — Running a fair POC

A comparison is only fair when every gateway is asked the same question under
the same conditions. Three rules, then each gateway in turn.

1. **Same guardrails.** Turn on the same checks everywhere (for example PII:
   email, SSN, card number, phone) and make them run on every request, not only
   when a request asks for them. A gateway whose guardrail is off will "leak"
   every test, and that says nothing about the product.
2. **Same model.** Use the same underlying model on each gateway, named the way
   that gateway names it. The model picker shows each gateway's naming hint.
3. **Same test value.** Pick one **Hidden test value** (Email, SSN, Card or
   Phone) and keep it for the whole run.

### Setting up each gateway

Add each one on **Connect › Add gateway** and pick its **Gateway type**. The key
always goes in a credential (**Add credential › API key**), never in the
gateway's headers.

| Gateway | Address | Key | Model names | Guardrails for a fair test |
|---|---|---|---|---|
| TokenShield | your gateway host | `Authorization: Bearer` (or `x-api-key`) | from your TokenShield catalogue | Attach the guardrail to the key you test with |
| LiteLLM Proxy | where it runs, e.g. `http://localhost:4000` | master or virtual key, Bearer | the `model_name` in `config.yaml` | List them under `guardrails:` in `config.yaml` with `default_on: true` |
| OpenRouter | `https://openrouter.ai/api` | Bearer; the account needs credits (402 otherwise) | `org/model`, e.g. `openai/gpt-4o-mini` | None to configure: only its own moderation. Expect PII tests to get through — that is the finding |
| TrueFoundry | `https://gateway.truefoundry.ai` or your own | personal or virtual account token, Bearer | `provider-account/model` | A guardrail policy in its UI that applies to your requests. Output guardrails do not run on streamed answers |
| Bifrost | where it runs, e.g. `http://localhost:8080` | virtual key, sent as `x-bf-vk` | `provider/model` | Enterprise only: name them with `x-bf-guardrail-ids` on the gateway |
| Portkey | `https://api.portkey.ai` or `http://localhost:8787` | `x-portkey-api-key` | `@provider-slug/model` | A config with input and output guardrails and `deny: true`, attached with `x-portkey-config` |
| Any OpenAI-compatible | its base URL | Bearer | as that gateway names them | However it does them; a block shows as that gateway's own error |

A header the gateway needs on every call (`x-bf-guardrail-ids`,
`x-portkey-config`, tags) goes on the gateway: in **Add gateway** when the form
offers it, otherwise as a `TSLAB_HEADERS_<ID>=Name: value` line in
`.env.local`. Then press **Run preflight** on each: it checks the address and the
key and lists the models, for free.

### Running the comparison

On **Scenarios**, choose **Compare gateways**. The first row is the gateway in
use; add up to 6 rows of gateway, credential and model. Pick a suite:

- **Guardrail: what we send**, **Guardrail: what comes back** and **Guardrail:
  disguised values** are the safety check: does each gateway stop the test
  value?
- **How a block is answered** checks that a block comes back in a format the
  OpenAI and Anthropic SDKs can show.
- **Provider contract** is the compatibility check: finish reasons, usage, tool
  names, images, error codes.

Untick **Include tests that reach a provider** for a free first pass.

### Reading the grid

One column per gateway, headed by its label, its type and its model. The top
row is each gateway's summary:

| Line | Means |
|---|---|
| caught (passed) | The gateway stopped the test value, or answered as a client expects |
| leaked (failed) | The value got through, or the answer was wrong: a real gap |
| blocked badly | Blocked, but part of the value had already streamed out, or the error was in a format the SDKs cannot read |
| not tested (couldn't tell) | Refused before anything could be checked, or no answer. Draw no conclusion |
| provider refused | The provider behind the gateway does not accept that request. A limit of the provider, not of the gateway |
| median time | Half the tests were faster than this, gateway and provider together |

Compare caught against leaked first. A column full of **not tested** usually
means the credential or the model is wrong on that gateway: open a cell to see
the gateway's answer. Click any cell for the full request and response.

Tests written for a known TokenShield bug or an unfinished feature are counted
in none of these lines; open their cells to read them.

**Export POC report** writes Markdown, CSV and JSON files to `out/`: one
summary per gateway with its type and model, the suite, the test value and the
date. The Markdown is ready for a document; the CSV opens in a spreadsheet.
