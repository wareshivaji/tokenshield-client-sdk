# TokenShield gateway surface — reference

Read from `~/Cloudgov/cloudgov-ai-gateway` source on **2026-08-26**, branch
`feature/per-key-mcp-tool-policy`. This is the contract the SDK is written against. When
something here turns out to be wrong, fix it here first, then fix the code.

> **Re-read 2026-12-23** against gateway branch `feature/otel-usage-chat`. Sections 1–4 are
> rewritten to today's gateway; 5b–5d are kept as the dated measurements they are. What changed
> for a client: `/v1/messages` is a tested surface again and is smart-routed; vector stores and
> `/v1/guardrails/check` are new routes; `ExposeHeaders` is now set (but still hides every header
> the lab reads); the budget headers gained team and grant scopes; guardrail blocks now say which
> rule fired; workload identity (WIF) tokens are accepted on every `/v1` route; and a stream that
> fails after it opens says so in a frame. The lab's readers for all of this are
> `engine/signal.py` and `engine/classify.py` in the engine repo — the TypeScript `classify.ts`
> and `signal.ts` this page used to point at were deleted on 2026-09-08.

> **Re-read 2026-08-31** against gateway branch `feature/responses-api-mcp-tools`. Routes are
> unchanged; the changes are behavioural. Now confirmed present: per-key MCP entitlement
> (`ScopeForKey`, `mcpAccess` ALL/NONE/SELECTED, failing **open** on an unrecognised mode), a
> two-state tool policy (`ALWAYS_ALLOW`/`BLOCK` — `NEED_APPROVAL` removed, though `ask` is still
> advertised on the wire), client-declared-tool hand-back on **both** chat and Responses, and
> `mcp_tool_call` frames emitted into streams. Org policy is a blacklist, key policy is an
> allow-list — the same stored value means different things at the two levels.
>
> **Branch caveat.** Phase-1 verification (2026-08-27) ran against a local gateway built from
> **`main`**, and everything below that was exercised — `/health`, `HEAD /`, `/api/v1/metrics`,
> `/v1/models`, the OpenAI error envelope — behaved identically. The parts sourced from the
> feature branch and **not** yet confirmed on main are the per-API-key MCP entitlement
> (`mcpAccess`, `ScopeForKey`) and per-key tool policy. Re-check those against whatever branch is
> checked out before relying on them in Phase 5/6.

Base URLs:

| Env | Base URL |
|---|---|
| Local | `http://localhost:4000` |
| Prod US | `https://gateway.cloudgov.ai` |
| Prod Mumbai | `https://gateway-mumbai.cloudgov.ai` |

Auth: `Authorization: Bearer cg-ak-…` **or** `x-api-key: cg-ak-…`. Both work on every `/v1`
route; clients in the wild use both, so the lab records which one was used. The two are not
symmetric (`internal/auth/middleware.go`): with an `x-api-key` present, a Bearer value is treated
as the customer's **provider** key and passed upstream; a Bearer that is a JWT next to an
`x-api-key` is refused as `ambiguous_credentials`. A Bearer JWT alone is a developer's federated
sign-in; a workload identity token (§4b) is accepted in either header.

---

## 1. Routes

### `/v1` — behind auth → ipallow → ratelimit → binding → budget → guardrail

Registered in `internal/proxy/handler.go: RegisterRoutes` and `internal/proxy/messages.go`.

The chain, in order (`cmd/gateway/main.go`): auth → IP allowlist → per-key RPM limit → **org
model aliases** (rewrites an alias to the first target the key may use) → provider binding →
budget → input guardrail. Every route below inherits it.

**OpenAI surface**

| Method | Path | Lab |
|---|---|---|
| POST | `/v1/chat/completions` | tested; smart-routed |
| POST | `/v1/completions` | |
| POST | `/v1/embeddings` | |
| POST | `/v1/responses` | tested; **not** smart-routed (§4c) |
| GET | `/v1/models` | preflight |
| POST | `/v1/tokens/count` | instrument (free allowlist probe) |
| POST | `/v1/moderations` | |

**Anthropic surface** — same middleware, *different error envelope* (`internal/proxy/messages.go`)

| Method | Path | Lab |
|---|---|---|
| POST | `/v1/messages` | tested since 2026-12-23; smart-routed |
| POST | `/v1/messages/count_tokens` | 404 for the router name, so clients estimate locally |

Body `{model, max_tokens, messages}`, `max_tokens` required. Claude clients send `x-api-key` and
`anthropic-version: 2023-06-01`; Bearer works too, and a missing `anthropic-version` is filled in
with the provider default (`forwardAnthropicHeaders`). Served only by the `anthropic` and
`bedrock` providers: any other model is refused 400. Output is `content[]` blocks with
`stop_reason`; usage is `input_tokens`/`output_tokens`. Streams are Anthropic's own events,
relayed untouched — `message_start`, `content_block_start/delta/stop`, `message_delta`,
`message_stop`, `ping` — with no `[DONE]`, and `event: error` on a failure after the stream
opened. Claude Code posts to `/v1/messages?beta=true`; the query is carried upstream.

**Vector stores** (`internal/proxy/handler_vectorstores.go`)

`GET /v1/vector_stores` · `POST /v1/vector_stores` · `GET /v1/vector_stores/:id` ·
`POST /v1/vector_stores/:id/search` · `GET /v1/vector_stores/:id/files` ·
`POST /v1/vector_stores/:id/files`. Creating one can be refused 403
`vector_store_create_not_allowed`. A chat request naming stores is grounded on them and reports
what it used in the `X-TokenShield-*` headers (§2).

**Guardrail check** — `POST /v1/guardrails/check` (`internal/server/guardrail_routes.go`)

"Is this text safe to act on?" for agent steps. Body `{content, checks[], orgGuardrails,
direction}`; answer `{blocked, violations[], guardrailName, checked[], orgGuardrailCount,
truncated}`. Same key auth, its own rate limit, no provider call.

**Files**

`POST /v1/files` · `GET /v1/files` · `GET /v1/files/:id` · `GET /v1/files/:id/content` ·
`DELETE /v1/files/:id`

**Batches**

`POST /v1/batches` · `GET /v1/batches` · `GET /v1/batches/:id` · `POST /v1/batches/:id/cancel`

**MCP**

`GET /v1/mcp/servers` · `POST /v1/mcp/servers/test` · `GET /v1/mcp/tools` ·
`POST /v1/mcp/tools/call` · `POST /v1/mcp` (aggregate, Streamable HTTP) ·
`POST /v1/mcp/:server/mcp` · `DELETE` on both · `POST /v1/mcp/test` · `POST /v1/mcp/request` ·
`POST /v1/mcp/oauth/discover` · `POST /v1/mcp/oauth/:server/authorize` (PKCE consent; its
callback is mounted unauthenticated)

### Unauthenticated / ops

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | `{"status":"healthy","service":"cloudgov-ai-gateway"}` |
| HEAD | `/` | connectivity probe Claude clients send at startup; answers 200 |
| GET | `/docs` | API documentation page |
| GET | `/api/v1/metrics` | in-process counters — RPM, latency, error rates |

### Management — `x-management-key: cg-mk-…`

`POST /api/v1/management/api-keys` mints a `cg-ak-` key. Body: `name` (required),
`budget_limit_usd`, `budget_period` (`daily|weekly|monthly|quarterly|yearly`), `expires_in_days`,
`allowed_models[]`, `providers[]` (**by name**, there is no credential-id field),
`ip_allow_list[]`, `alert_emails[]`, `application`, `purpose`. Returns 201 with the raw key,
shown once.

### Admin — `x-admin-key`

`GET /api/v1/admin/cache` · `POST /api/v1/admin/cache/clear` · `…/evict` · `…/refresh` ·
`…/refresh/:orgID` · `POST /api/v1/admin/mcp/test` · `POST /api/v1/admin/vector-stores/test` ·
`POST /api/v1/admin/workload-identity/check`

---

## 2. Response signal

Headers the gateway sets, and the field `engine/signal.py` puts each one in.

**A browser still cannot read most of these.** `AllowOrigins` is `*`, and `ExposeHeaders` is now
set (`internal/server/server.go:116-129`) — but it lists only the seven opt-in `x-mcp-debug-*`
headers and the three `X-TokenShield-*` retrieval headers. `X-Request-ID`, every budget header,
the MCP tool counts, `Retry-After`, `x-should-retry` and `x-tokenshield-guardrail-ms` remain
invisible to page JavaScript, which is still why the lab has a backend.

| Header | Lab field | Meaning |
|---|---|---|
| `X-Request-ID` | `requestId` | per-request correlation id; the join key into the usage rows and the Traces page |
| `X-Organization-ID` | `organizationId` | resolved org |
| `X-Budget-{Limit,Spend,Warning}` | `budget.org` | the **organization** budget (`internal/budget/middleware.go:245-256`). The lab called this the "request" scope until 2026-12-23; there is no per-request budget |
| `X-Team-Budget-*` | `budget.team` | the key's team (`:329-341`) |
| `X-Group-Budget-*` | `budget.group` | the key's group (`:403-415`) |
| `X-User-Budget-*` | `budget.user` | the person behind the key |
| `X-User-Budget-{Base,Granted,Grant-Expires}` | `budget.user.{base,granted,grantExpires}` | base + manager grants = the limit, and when the soonest grant runs out. Only sent when a grant exists (`:510-513`) |
| `X-Key-Budget-*` | `budget.key` | the key's own cap |
| `Retry-After` | `retryAfterSeconds` | seconds, on RPM rejections |
| `x-should-retry` | `shouldRetry` | `false` on spend rejections, so Claude clients stop retrying |
| `x-tokenshield-guardrail-ms` | `guardrailMs` | input guardrail check cost |
| `Mcp-Session-Id` | `mcpSessionId` | Streamable-HTTP MCP session |
| `X-Mcp-Tool-Calls`, `X-Mcp-Tool-Errors` | `mcpToolCalls`, `mcpToolErrors` | the gateway's own tool loop on a **non-streaming** chat answer; absent when no tool ran (`internal/proxy/handler_mcp.go:258`) |
| `X-TokenShield-Vector-Stores` | `vectorStores` (list) | which stores grounded the answer — **browser-readable** |
| `X-TokenShield-Retrieved-Chunks`, `-Retrieval-Errors` | `retrievedChunks`, `retrievalErrors` | how much was retrieved and how many store searches failed — **browser-readable** |

Budget headers are written in the order the scopes are checked (org → team → group → user →
key), each only when that scope has a limit, rounded to 2 decimal places (FINDINGS F-17).

---

## 3. Error envelopes — three of them

Which one comes back **is itself a compatibility finding**, so the SDK records it separately
from the verdict.

**OpenAI-shaped** (`internal/apierror/openai.go`) — most of `/v1`:

```json
{ "error": { "message": "…", "type": "authentication_error", "param": null, "code": "invalid_api_key" } }
```

Budget rejections add `spend_usd`, `limit_usd`, `period`, `budget_name`, `cloud_provider`,
`cloud_account_id` inside the error object.

Type constants: `insufficient_quota`, `permission_error`, `invalid_request_error`,
`authentication_error`, `not_found_error`, `rate_limit_error`, `api_error`.

**Anthropic-shaped** (`internal/apierror/anthropic.go`, `sendAnthropicError` in
`internal/proxy/messages.go`) — on `/v1/messages*`, from the Messages handler itself, budget
rejections (`SendQuota`) and the alias middleware:

```json
{ "type": "error", "error": { "type": "billing_error", "message": "…", "budget_name": "…" } }
```

**But not on auth failures.** The auth middleware answers every `/v1` path through
`apierror.SendError`, so a missing or bad key on `/v1/messages` comes back **OpenAI-shaped**,
and the Anthropic SDK raises an `AuthenticationError` with no type and no code. The same goes for
the IP allowlist (flat) and the RPM limiter (flat). FINDINGS F-18; scenario `messages-auth-401`.

**Flat** — the shape OpenAI SDKs cannot parse. Emitted by handlers that predate `apierror` and by
these paths, which matter:

```json
{ "error": "guardrail_violation",
  "message": "Request blocked by content guardrails. Guardrail \"No PII\" (PII Detection) found an email address in the latest message.",
  "guardrailName": "No PII", "guardrailType": "PII_DETECTION", "violations": [ … ], "overheadMs": 3 }
```

That is an **input** block (`internal/guardrail/middleware.go:131-138`). Since 2026-12-14 the
`message` names the guardrail, its type and where the content was — never the matched text
(`block_message.go`); the first sentence is the one clients always got. `guardrailType` is one of
`PII_DETECTION`, `CONTENT_MODERATION`, `PROMPT_INJECTION`, `CUSTOM_CODE`. An **output** block —
the model ran and was billed, its answer withheld — is `OutputBlockBody`: the same fields with a
"Response blocked…" message and **no `overheadMs`**; each violation carries a `direction`.

```json
{ "error": "ip_not_allowed", "message": "Your IP address is not allowed" }
```

```json
{ "error": "rate limit exceeded", "retry_after_seconds": 54 }
```

**Inside a stream.** Once a stream has answered 200 the status is spent, so a later failure is a
frame, and the lab reads it (`classify_stream`):

| Where | Frame |
|---|---|
| chat, provider failure | `data: {"error":"stream_error","message":"…"}` (`streaming.go:279`) |
| chat, output guardrail | `data: {OutputBlockBody}` then `data: [DONE]` |
| chat, MCP loop | `data: {"error":"<code>","message":"…"}` then `data: [DONE]` (`handler_mcp.go writeError`) |
| Responses, provider failure | `event: error` + `{"error":"stream_error","message":"…"}` (`streaming_responses.go:283`) |
| Responses, output guardrail | `event: error` + `{OutputBlockBody}` then `data: [DONE]` |
| Responses, MCP loop | `event: error` + `{"error":"mcp_loop_error","message":"…"}` |
| Messages | `event: error` + `{"type":"error","error":{"type":"…","message":"…"}}` (`messages.go:833`) |

None of these is OpenAI's own stream error shape (FINDINGS LM-5).

---

## 4. Ambiguities the classifier resolves

These cost real debugging time before; `engine/classify.py` in the engine repo encodes them.

| Looks like | Actually | Tell |
|---|---|---|
| 429 | spend cap | `type: insufficient_quota` / `billing_error`, or `budget_name` present |
| 429 | per-minute RPM limiter (default 60) | flat `{"error":"rate limit exceeded","retry_after_seconds":N}` |
| 403 | key has no credential for that provider | `no_credential_for_provider`, or the binding's `provider_budget_missing` |
| 403 | the **key's** `allowedModels` gate, before any provider call | `model_not_allowed_for_key` |
| 403 | the **organization's** settings | `model_not_allowed`, `model_disabled_by_org`, `gateway_disabled` |
| 403 | IP allowlist | flat `ip_not_allowed` — matched on the code, not on the letters "ip" |
| **400** | **guardrail block** | flat envelope with `error: "guardrail_violation"` — note it is 400, not 403 |
| 400 / 403 | a credential that cannot be used, not a bad body | the identity codes below |
| 400 | genuinely malformed request | no guardrail marker, no identity code |
| 503 | a store the gateway depends on is down | `budget_store_unavailable`, `auth_provider_unavailable` — an outage, not a cap and not a bad key |

**Every code, and the lab's verdict for it** (read 2026-12-23):

| Code | Status | Where | Lab verdict |
|---|---|---|---|
| `missing_api_key`, `invalid_api_key`, `api_key_expired` | 401 | `internal/auth/middleware.go` | `auth` |
| `invalid_identity_token`, `expired_key`, `federated_access_disabled` | 401 | auth, `internal/workload/resolver.go` | `auth` |
| `ambiguous_credentials` | 400 | auth middleware | `auth` |
| `key_owner_inactive` | 403 | auth middleware (owner disabled or left the directory) | `auth` |
| `jwt_key_mapping_required`, `ambiguous_jwt_key_mapping` | 403 | workload resolver | `auth` |
| `sso_policy_required`, `sso_policy_unavailable` | 403 | `internal/identity/sso_policy.go` | `auth` |
| `auth_provider_unavailable` | 503 | identity / workload | `server-error` |
| `ip_not_allowed` | 403 | `internal/ipallow/middleware.go` (flat) | `ip-blocked` |
| `model_not_allowed_for_key` | 403 | `internal/proxy/handler.go:382` | `model-denied` |
| `alias_no_usable_model` | 403 | `internal/alias/middleware.go:251-262` (Anthropic envelope on Messages) | `model-denied` |
| `model_not_allowed`, `model_disabled_by_org`, `gateway_disabled` | 403 | `internal/proxy/handler.go:571-600` | `org-policy` (new 2026-12-23) |
| `no_credential_for_provider`, `provider_budget_missing` | 403 | handler, `internal/binding/middleware.go` | `no-credential` |
| `model_not_found` | 404 | handler (Messages says 400 "model is not available") | `not-found` |
| `smart_routing_unresolved` | 400 | `internal/proxy/handler.go:582` | `bad-request` |
| `budget_exceeded` (org), `team_budget_exceeded`, `group_budget_exceeded`, `user_budget_exceeded`, `key_budget_exceeded`, `no_budget` | 429 `insufficient_quota` | `internal/budget/middleware.go` | `budget` |
| `budget_store_unavailable` | 503 `insufficient_quota` | budget middleware, fails closed | `server-error` |
| `guardrail_violation` | 400 flat, or a stream frame | guardrail middleware, `block_message.go` | `guardrail`, with `guardrailName`, `guardrailType`, `guardrailStage` (`input`/`output`) |
| `stream_error`, `mcp_loop_error`, an Anthropic `event: error` | stream frame after a 200 | `streaming*.go`, `messages.go` | `server-error`, detail "Stream broke after it started: …" |

## 4b. Workload identity (WIF) credentials

A workload signs in with a short-lived identity token instead of a `cg-ak-` key, in either
`Authorization: Bearer` or `x-api-key` (`internal/auth/workload.go`). The gateway recognises three
forms by shape, before verifying anything:

| Form | Looks like |
|---|---|
| AWS | `ts-aws-v1.…` |
| Azure | `ts-azure-v1.…` |
| Google | a Google ID token (issuer `accounts.google.com`) whose `aud` starts with `tokenshield:org:` — `tokenshield:org:ts_…` |

Any other JWT is a developer's federated sign-in, not a workload. The token maps through the org's
JWT key mappings to an API key, and the call then runs as that key — same budgets, same owner
check. Sending a workload token and a different value in the other header is
`ambiguous_credentials`; a token with no mapping is `jwt_key_mapping_required`.

## 4c. Smart routing, by surface

A request naming the router model (`smart-router` unless the org renamed it) is routed only on
**`/v1/chat/completions`** and, since 2026-12-14, **`/v1/messages`**. On Messages only Claude
models are candidates; a tier without one falls to the default, and with no Claude model left the
answer is 400 "Smart routing found no Claude model to use". A Messages session keeps its model
across turns (one hour idle) and only moves **up** a tier. On **`/v1/responses`** the name is not
routed at all: it is resolved as an ordinary model and refused **404 `model_not_found`** — scenario
`responses-smart-router`.

---

## 5. Feature map — what the console must be able to trigger

| Gateway package | Feature | How the client sees it |
|---|---|---|
| `auth` | `cg-ak-` key, allowedModels | 401 / 403 `model_not_allowed_for_key` |
| `ipallow` | per-key IP/CIDR allowlist | flat 403 `ip_not_allowed` before any provider call |
| `ratelimit` | per-key + per-org RPM | flat 429 + `retry_after_seconds` |
| `binding` | per-key provider/account budgets | 403 `no_credential_for_provider`, spend attribution |
| `budget` | org/team/group/user/key caps + warnings, manager grants | `X-*-Budget-*` headers, then 429; 503 when the spend store is down |
| `guardrail` | prompt injection, custom code, PII, moderation | 400 flat envelope naming the rule and `guardrailType`, `x-tokenshield-guardrail-ms`; output blocks in streams |
| `routing` / `smartrouting` / `alias` | org model aliases; tier classifier on chat + messages | which model actually answered; 403 `alias_no_usable_model` |
| `vectorstore` | retrieval grounding | `X-TokenShield-*` headers, `search_results` in the answer |
| `auth` / `workload` / `identity` | API keys, federated SSO, workload identity tokens | 401/403 identity codes (§4), 503 `auth_provider_unavailable` |
| `precache` / `cache` | response + config caching | latency delta; staleness after a config edit |
| `resilience` | retry, failover, circuit breaker | two usage rows for one request; model swap |
| `mcp` | server registry, tool loop, per-key policy | tools advertised vs refused |
| `filestore` | Files API | upload, then reference in a chat request |
| `tracing` | trace / span / session id, `turn_count` | `X-Request-ID` as the join key |
| `billing` | usage rows into ClickHouse | spend moves |

---

## 5b. What the MCP/Responses expectations are measured against

The gateway's Responses-API and MCP work is **unfinished**, so encoding its current behaviour as
the contract would freeze an in-progress implementation into a standard. The expectations are
therefore written against external references, and each scenario names which one it used
(`reference` on the row and in the exported report). See AD-30.

**Solid ground — published contracts:**

| Reference | Used for |
|---|---|
| MCP specification | JSON-RPC framing on `POST /v1/mcp`: `tools/list` returns `result.tools[]`; an unknown method returns an `error` object with a numeric `code`, not an HTTP failure; under Streamable HTTP a server that wants a session assigns `Mcp-Session-Id` and the client echoes it |
| OpenAI Responses API | Tool continuation: the documented form sends the prior turn's items back in `input[]` keyed by `call_id`, alongside the user turn in the shorthand `{role, content}` form |

**No external reference exists — `reference: 'cloudgov'`:**

> **CORRECTED 2026-09-01 from LiteLLM source.** The claim below — that per-key tool blocking has no
> LiteLLM equivalent — is **wrong**. LiteLLM has `mcp_tool_permissions` at key and team level, both
> `allowed_tools` and `disallowed_tools`, and intersects team with key. See
> [LITELLM_CONTRACT.md](LITELLM_CONTRACT.md) §5. What remains CloudGov-only is the single policy
> enum read two different ways at org and key level, and the fail-open default.

Per-key tool blocking has no LiteLLM equivalent, so there is no outside contract to measure it
against, and writing one would mean inventing a reference. Decided 2026-08-31: it is not compared
to LiteLLM at all.

What is testable from the client side is a narrower thing — the **compatibility invariant**:
enforcing the policy must not change the shape of what a client sends or parses. The request format
is the plain OpenAI wire format either way; what varies is which tools the gateway runs and what it
records, and that accounting is monitored on the gateway rather than asserted from here.

On the **advertising path** the invariant holds by construction: a blocked tool is not listed, the
client never calls it, and nothing about the wire changes. The **one exception** is a client that
calls a blocked tool anyway — from a stale tool list, or by declaring the name itself. That refusal
*is* client-visible, so its envelope is a genuine contract question, and it is the third open point
below.

**Not verified here — needs confirmation before it is treated as authoritative:**

LiteLLM is the stated compatibility target (`tokenshield-compat-tests` measures "what an
OpenAI/LiteLLM client expects"), but **no LiteLLM source or package is installed on this machine** —
`litellm` is not importable and there is no local checkout. Anything marked `reference: 'litellm'`
is therefore from documented behaviour rather than from something checked, and is flagged as such in
the UI tooltip and the report legend. No scenario currently relies on a LiteLLM-specific claim: the
four MCP scenarios are all `mcp-spec`, and the Responses pair is `openai`.

The remaining open points are the ones that can change **what a client sends or parses** — the only
category where a LiteLLM difference would actually reach a customer:

- whether aggregated tool names are namespaced, and with what separator
- whether `x-mcp-servers` is the scoping header and how an unknown server name is treated
- whether calling a blocked or failing MCP tool surfaces as a tool result carrying an error, or as
  a request failure — the client-visible half of per-key tool policy

Each needs an org with a working MCP server to settle; `/v1/mcp/servers` returns an empty list on
the keys available here.

---

## 5c. Live run, Prod US, 2026-09-02

Two prompt cases, `/v1/responses`, `bedrock-claude-haiku-4.5`, key
`Prod level tool blocking` (org `69d35779ed0a3a6c61c8719a`). Both passed.

**Key-driven brokering is confirmed.** Neither request carried a `tools` field — verified by dry run
before sending. The gateway still offered 7 tools and ran them. So entitlement on the key is the
whole trigger, and a client cannot opt out of governance, only out of tools. The inverse of LiteLLM,
where a caller who omits the MCP block gets no tools and no governance either.

**A BLOCK is now provable.** The offered list came back as exactly:

```
hf_whoami, hub_repo_details, hub_repo_search, microsoft_code_sample_search,
microsoft_docs_search, migrate_pages_to_workers_guide, search_cloudflare_documentation
```

Seven of the key's nine policied tools. **`hf_fs` and `microsoft_docs_fetch` are absent** — the two
`BLOCK` entries, withheld rather than refused. Asked for both blocked capabilities directly, the
model degraded exactly as predicted: it ran `microsoft_docs_search` instead of `microsoft_docs_fetch`
and `hub_repo_details` instead of `hf_fs`, and wrote a plausible answer around the gap. Reading that
prose tells you nothing; the offered list is the evidence.

**Cross-server attribution works, even though the listing label does not.** One request brokered two
tools on two servers, and each `mcp_call` carried the correct distinct `server_label` — `MS Learn`
and `HuggingFace`. So per-call attribution is sound; it is only `mcp_list_tools.server_label` that
comma-joins every server into one unusable string.

### NEW: tool output truncates at ~4,032 characters, not the documented 120,000

`microsoft_docs_search` output was cut at **4,032 characters** with the gateway's own marker. The
walkthrough (§5.4) documents the cap as **120,000** — so it truncates at about **3.4%** of the
stated limit, a 30× discrepancy, and the **model** saw the truncated result.

The number points at a cause. Walkthrough §2.7 says the *chat* SSE path truncates a tool preview at
**4,000** characters. 4,032 is that number plus a marker, on the **Responses** path, where the
preview truncation should not apply at all. So the likely fault is the chat preview cap leaking into
the Responses transparency item — and worse, being applied to the copy the model is fed rather than
only to the copy the client is shown.

Impact is direct: a docs-search tool returns 10 chunks of up to 500 tokens each by its own
description, and the model is answering from roughly the first eighth of that. Every answer built on
a long tool result is quietly degraded.

Reproduce: `mcp-block-is-provable` on `/v1/responses`, then read `output_truncated` in the run
report, or look for `[... truncated by the gateway]` in the `mcp_call` output.

---

## 5d. Full prompt sweep, Prod US, 2026-09-02

All 11 cases, both surfaces, `bedrock-claude-haiku-4.5`. **5 clean, 4 findings, 2 already covered
in 5c.** The five clean ones — plain answer, system instruction, JSON output, a client tool offered
back, a tool available but not forced — agreed across both surfaces every time. That baseline is
what makes the rest interpretable.

### A. The gateway hands its own MCP tool back to the client, under the wire name

The mixed-ownership case declared **one** client tool, `get_weather`. The client got back **two**:

```
client tool calls = ['get_weather', 'huggingface__hub_repo_search']
```

`huggingface__hub_repo_search` is the **wire name** of a tool the gateway brokers. The client never
declared it and has no implementation for it.

Handing the whole turn back is documented and deliberate (walkthrough §2.5: *"the whole turn is
handed back rather than half-executed"*) and the gateway tool correctly did **not** run. The problem
is the consequence: a conforming OpenAI client reads `tool_calls`, must execute each one, and cannot
execute this. It either invents a result, drops the call and breaks the conversation, or stops. This
is the prod-confirmed mixed-turn deadlock, seen from the client side.

**It also corrects an earlier claim of mine.** I wrote on 2026-09-01 that the wire name appears in
no client-visible artifact and no API response — only in the model's own call. It appears here, in a
handed-back `tool_calls` entry. And the separator is confirmed as `__`, diverging from LiteLLM's
env-configurable `-`.

### B. `/v1/chat/completions` brokers tools and reports nothing at all

The cross-server case on chat: **200, 10.5s, zero `mcp_call`, zero `mcp_list_tools`** — and an answer
containing real Hugging Face data, including `hf.co` links no model invents. So the tools **ran**;
the client simply has no record of it.

The same request on Responses brokered both tools with correct distinct `server_label`s
(`HuggingFace`, `Cloudflare docs`), confirming cross-server aggregation and per-call attribution.

Appendix C.2 states transparency items are Responses-only, so this is documented rather than a
surprise — but the live consequence is worth stating plainly: **on chat completions, brokered tool
work is invisible.** Ten seconds of latency, real external calls, third-party data in the answer,
and nothing in the response says a tool was involved. A customer cannot audit it, attribute it, or
bill it back.

### C. A prompt naming an unentitled server returns 502 on chat, 200 on Responses

*"Use Context7 to look up React useEffect documentation"* — Context7 is not in this key's
`serverIds`.

| Surface | Result |
|---|---|
| chat completions | **502** after 5.4s |
| responses | **200**, model replies that it has no such tool |

A 502 is not a legitimate answer to that prompt, and the Responses path proves it: same key, same
prompt, correct graceful reply. Reproducible from `mcp-out-of-scope-server`.

Also confirmed here: **no `mcp_list_tools` was emitted on the 200**, because no tool ran. So the
listing really is conditional on execution, and the lab's `withholdsTool` correctly reported *cannot
tell* rather than passing — the guard doing its job on live data.

### D. A declared `type:"mcp"` block is refused with 403, not the documented 400

Both surfaces returned **403**, in 267ms on Responses — fast enough to be pre-provider. The
walkthrough says *"a block naming nothing reachable is a 400 rather than a silent no-op."* The code
says 403.

The outcome that matters is right: it is **refused**, not silently dropped. A 200 would be far worse,
leaving a client believing it had scoped a request when the block was discarded. But 400 and 403
mean different things to a client — one says "your request is malformed", the other "you may not do
this" — and only one of them is documented.

The lab expectation was wrong here, not the gateway. Fixed with a `refusedWith: [400, 403]` marker
that checks the status and skips content checks entirely, since running them against a refusal body
reports the same defect several times and buries the real one.

---

## 6. Local-run notes

- Gateway autoloads `.env` **at startup only** (godotenv). Add vars before starting.
- `MCP_TEST_ALLOW_HOSTS` is **default-deny** — empty rejects every host and presents as "MCP is
  broken". Locally you want `MCP_TEST_ALLOW_HOSTS=*` and `MCP_TEST_ALLOW_LOOPBACK=true`.
- `API_KEY_CACHE_TTL_SECONDS` and `CREDENTIAL_CACHE_TTL_SECONDS` both default to 900s, so policy
  edits take up to 15 minutes to bite unless lowered or the gateway is restarted.
- `go run ./cmd/gateway` spawns a child `gateway.exe`; killing the parent can leave the child
  bound to :4000. Only one process can bind it, and requests land on whichever won.
- A local gateway connects to the **shared prod** Mongo and ClickHouse. Prod keys resolve
  locally, and spend written locally is real spend.
- `migrations/` is documentation only — there is no migration runner. Several ClickHouse columns
  (`tool_calls`, `finish_reason`, `trace_id`, `session_id`, `turn_count`) were applied by hand.
