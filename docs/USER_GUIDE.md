# User guide

What each page is for, and how to convince yourself it works.

Start the lab:

```bash
# terminal 1 — the engine
cd ~/Cloudgov/tokenshield-lab-engine
python -m uvicorn engine.app:app --host 127.0.0.1 --port 8801

# terminal 2 — the UI (run build:probe once, and after any change to packages/client)
cd ~/Cloudgov/tokenshield-client-sdk
npm run build:probe
npm run dev:web
```

Open **http://127.0.0.1:5173**. Stop each with **Ctrl+C in its terminal**. An engine started before
a code change keeps serving the old code until you restart it.

Three things are true on every page:

- **The target strip at the top** always names the gateway, the credential and the auth header the
  next call will use. The credential is either an API key or a **workload identity** (AWS, GCP,
  Azure, or a pasted token — set up with `TSLAB_WIF_<ALIAS>` lines in `.env.local`). If you only
  read one thing before believing a result, read that.
- **The exchange log at the bottom** records every call the lab has made this session. Click any
  row for its detail, in four tabs: **Overview** (verdict, guardrail, gateway signal, budgets),
  **Request**, **Response**, and **Usage record**, plus **copy as curl** to reproduce it elsewhere.
- **Usage record** answers "did the gateway record this request?". It reads the request's row from
  `ai_gateway_otel_spans` by its `X-Request-ID` and checks it against what the lab saw: status,
  endpoint, model, tokens, sign-in method, cost. Read-only; it needs a
  `TSLAB_CLICKHOUSE_<PROFILE_ID>` line in `.env.local`, and the tab says how when it is missing.
  Today the gateway writes that table for chat completions and responses only.

Anything that reaches a provider says **"Uses real tokens"** next to its button. Everything else is
free. Every page opens with a short **How to use this page** guide, and the page you are on is in
the URL (`#/playground`), so a refresh keeps it.

---

## 1 · Connect

**What it is for.** Answering "can I use this gateway with this key, right now?" before you waste
time on anything else.

**Try this.**

1. Pick a profile and a key, press **Run preflight**. Six checks, no provider call, costs nothing.
2. Look at **Models available to this key** — that is the key's real `allowedModels`, not the
   gateway's full catalogue. Two keys on the same org will show different lists.
3. Press **+ add** next to *Gateway*, enter a label and `https://gateway-mumbai.cloudgov.ai`, and
   preflight it. It appears immediately — no restart.
4. **Reload the page.** The gateway you added is still there, because the backend holds it and the
   tab holds nothing. Now restart the backend and it is gone — session targets are memory-only, and
   the dropdown says so.
5. Try adding a key whose alias already exists. It is **refused**, not silently preferred.

   To sign in with workload identity, press **+ add** next to *Credentials* and pick **Workload identity: make the token here**. Enter an alias, your AWS profile (blank = your default login), the audience from TokenShield › Settings › Workload Identity, and the region, then press **Make token**. The engine signs in with the AWS login on this machine, selects the new credential, and makes a fresh token whenever the last one is about to expire. **Copy token** gives you that first token for TokenShield's "Test a token" tab. Google Cloud and Azure work the same way with a service account or an app id.

6. Read **MCP servers and tools for this key**. This is the sixth check, and it is free — 
   `GET /v1/mcp/servers` generates nothing. It answers *which servers, and which tools on them*,
   with the policy on each: `allow` in green, `block` in red, `ask` in amber.

   Two things make this the authoritative view. It goes **live on every call** rather than reading
   the gateway's 60-second cache. And unlike the `mcp_list_tools` item in a response, it appears
   whether or not a tool ran — that item is only emitted when the gateway actually brokers
   something, so it cannot answer "what does this key have".

   The blue name beside each tool is the **wire name** — `huggingface__hub_repo_search` — which is
   what the model is shown and what a refusal names. It is **derived here**, because the gateway
   returns it nowhere: both MCP endpoints, the `mcp_list_tools` item and `mcp_call` all report the
   upstream name instead. Copy it to force a call to a blocked tool and check the refusal says
   `policy_block` rather than `unknown_tool`.

   A key with servers but **zero usable tools** is called out on its own line — that integration
   will look broken to whoever configured it, and nothing else in the console says why.

**What good looks like.** Six green checks, a model list matching what you expect that key to have,
and an MCP tool list whose blocked entries are the ones you blocked.

---

## 2 · Playground

**What it is for.** Sending one request to any tested surface and seeing exactly what came back.

> **Scope.** The tested surfaces are `/v1/chat/completions`, `/v1/responses`, `/v1/messages`
> (Anthropic, back since 2026-12-23 — Claude Code and smart routing use it) and the two MCP
> endpoints. Text completions, embeddings and moderations stay out — the gateway is not being held
> to those. The token counter is still called as a free *instrument* for the allowedModels gate,
> but it is not a tab.

**Try this.**

1. Leave it on *Chat Completions*, press **Send**. You get the text, the token usage, the finish
   reason, and below that the full exchange.
2. Click a **probe** chip — say `stop as string ⚠`. It patches the body below and tells you what it
   is asking and what today's gateway is believed to do. Send it: you should get a 400, because that
   is a real bug. The `⚠` means *known broken*; if a `⚠` probe ever succeeds, something got fixed.
3. Edit the **request body** directly. It is the source of truth and is sent verbatim — nothing
   validates or "corrects" it, which is the only way to find out how the gateway answers a malformed
   request. Break the JSON and **Send** disables itself with the parser error.
4. Apply the `guardrail trip` probe and send. A guardrail block comes back as a **400** carrying a
   flat `{"error":"string"}` body — an envelope no OpenAI SDK can parse. This used to be shown on
   Moderations, which returned a 501 in the same shape; that surface is out of scope now, but the
   flat envelope is still reachable here, which is what matters.
5. Press **copy as curl** on any exchange. The credential comes out as `$TOKENSHIELD_KEY`, never the
   real or masked value, so it is safe to paste into a ticket.

---

## 3 · Streaming

**What it is for.** A streamed response is a shape over time, not one answer. This page shows the
shape.

**Try this.**

1. Prompt is already "Count from 1 to 20". Press **Stream**. Watch the text arrive.
2. Read **Timing**: when the first frame arrived, when the first *token* arrived, the longest stall.
3. Read **Frame timeline**: every frame, with an inline bar sized to the gap before it. A stall is
   visible without reading numbers.
4. Read **Conformance**. On a normal chat stream you will see most frames flagged for an empty `id`
   and `created: 0`. The text is fine; a strict client is not. This is the panel that finds things
   nobody notices.
5. Start a long stream and press **Stop**. Whatever arrived is kept, and the exchange records how
   far it got — including the gateway's `X-Request-ID`, which is the handle for asking whether it
   still billed.
6. Switch to *Messages (Anthropic)* and stream. Watch for a `200` followed by an `event: error`
   frame — a success status carrying a failure.
7. If the gateway ran MCP tools for you mid-stream, a **Tools the gateway ran for you** panel
   appears, built from `mcp_tool_call` frames — the only client-visible account of work the gateway
   brokered on your behalf. A call that starts and never finishes shows as
   `running (never completed)` rather than being dropped, because silently omitting it would report
   a hung tool as no tool at all.

---

## 4 · SDK compare

**What it is for.** Raw HTTP shows the response body. Only a real client shows what a developer's
`catch` block actually receives.

The clients are the ones our docs tell customers they can use, with the docs' names and order.
Each is compared with the same request sent by the **Lab baseline** (the lab's own plain HTTP
request). The page groups them:

| Group | Client | Package | APIs it can send |
|---|---|---|---|
| Plain HTTP | curl | `curl` | Chat Completions, Responses |
| Plain HTTP | REST API (Python) | `requests` (PyPI) | Chat Completions, Responses |
| Official SDKs | OpenAI Python | `openai` (PyPI) | Chat Completions, Responses |
| Official SDKs | OpenAI Node.js | `openai` (npm) | Chat Completions, Responses |
| Official SDKs | Go OpenAI | `github.com/openai/openai-go` | Chat Completions |
| Official SDKs | Anthropic Node.js | `@anthropic-ai/sdk` (npm) | Messages |
| Official SDKs | Anthropic Python | `anthropic` (PyPI) | Messages |
| Frameworks | LangChain | `langchain-openai` (PyPI) | Chat Completions |
| Frameworks | LangGraph | `langgraph` (PyPI) | Chat Completions |
| Frameworks | LlamaIndex | `llama-index-llms-openai-like` (PyPI) | Chat Completions |
| Frameworks | Python LiteLLM | `litellm` (PyPI) | Chat Completions |
| Frameworks | CrewAI | `crewai` (PyPI) | Chat Completions |
| Frameworks | OpenAI Agents SDK | `openai-agents` (PyPI) | Chat Completions |

The table at the top of the page shows the installed version of each. A client that is not
installed on the engine says why (for example, CrewAI needs Python 3.13 or older) and cannot be
picked. Clients that cannot send the chosen API are left out of the picker. Go OpenAI, CrewAI and
the OpenAI Agents SDK never stream, because their docs samples don't: with `"stream": true` in the
body the page says so.

**Try this.**

1. Leave Chat Completions, keep *Lab baseline*, add *OpenAI Python* and *OpenAI Node.js*, and
   send. The headline says whether the clients agree.
2. Apply the `guardrail trip` probe and send again. The Python SDK's error has no `type` or `code`;
   the gateway's sentence only appears inside the error text. That is what a Python developer gets.
3. Add the frameworks and send once more: each one shows what that framework hands its developer.
4. Switch the API to *Responses*: the picker keeps the four clients the docs show for it. Switch to
   *Anthropic Messages*: it moves to the two Anthropic SDKs.
5. Set **Retries** and send something a client retries (a 429 or 5xx): every attempt is shown.
6. Note the **headers each client added** — the `x-stainless-*` set from the official SDKs. Real
   customer traffic carries them.

---

## 5 · Governance

**What it is for.** "Do my key's limits work?" — the refusals that are *supposed* to happen, and
whether they arrive in a form a client can act on.

Six cards, one per limit. Each says what the limit does, what the lab sends, the correct refusal
(status and code), and what the key needs for that refusal to appear. Every card has **Try it** on
the page itself:

| Card | Correct refusal | Cost |
|---|---|---|
| Allowed models | 403 `model_not_allowed_for_key` | free (token counter) |
| Provider access | 403 `no_credential_for_provider` / `provider_budget_missing` | free |
| Requests per minute | 429 rate limit exceeded | free (burst of `GET /v1/models`) |
| IP allow list | 403 `ip_not_allowed` | free |
| Key budget | 429 `key_budget_exceeded` | one tiny chat request |
| Content guardrails | 400 `guardrail_violation` | one chat request (default text is a made-up SSN) |

Each result reads **Refused correctly**, **Refused, but not as expected**, **Refused by something
else**, or **Not refused** — the last one says what the key needs.

**Try this.**

1. With your normal key, press **Try it** on *Allowed models* and *IP allow list*. Both are free.
2. Press **Try it** on *Content guardrails* with the default text and see whether your org's PII
   rule blocks it. If nothing blocks, the card says whether the org has no rules or none matched.
3. **Create a test key** is at the bottom, because it creates a **real** API key in the gateway.
   Needs a `cg-mk-` management key. Give it a tiny budget, an IP list or one allowed model, and the
   cards above will refuse with it.

---

## 6 · Tools & MCP

**What it is for.** The two ways a model uses tools through the gateway, on two tabs:
**Tool calling** (functions your own code defines — one reply takes two or three HTTP requests, and
this runs the whole conversation) and **MCP servers** (what this key may reach through the gateway).

**Try this — Tool calling tab.**

1. Leave `get_weather` selected, press **Run tool loop**. You get a turn timeline: turn 1 offers the
   tool and comes back `finish_reason: tool_calls`; the lab executes it locally; turn 2 sends the
   result and the model answers using it.
2. Select **both** tools and ask for weather *and* time. Two calls in a single turn, each with its
   own id and parsed arguments.
3. Set **tool_choice** to *force get_time* while asking about the weather. It should call only
   `get_time`. It calls **both** — naming a tool does not restrict to it.
4. Set it to `none` (prose, no calls) and `required` (a call is forced even for "Say hello").
5. **Switch the surface to `/v1/responses`** and run the loop again. Same conversation, different
   shapes at every step: the tool is declared flat instead of nested under `function`, the call
   comes back as a `function_call` item inside `output[]`, and the continuation goes back as
   `input[]` items keyed by `call_id`. Tick **send the other surface's tool shape** to make the
   realistic client mistake on purpose — reusing a chat tool definition on Responses.
**Try this — MCP servers tab.**

1. Press **List servers and tools**. You get each server and tool with its policy — `allow` /
   `block`, with `ask` highlighted if present, because the gateway still advertises that value for
   a state its enforcement model no longer has. If you get `{"servers":[]}`, note that this endpoint
   cannot tell "none configured" from "discovery failed".
2. Press the plug button on a server to check it is actually up — the only honest answer to "is
   this server up?", as distinct from "does the gateway list it", which it does either way.
3. Use **Call a tool**: pick a server and tool, give JSON arguments, and call it through the gateway
   with no model involved. The tool really runs.

---

## 7 · Scenarios

**What it is for.** The Playground answers "what does this do?". A scenario answers "is it still
doing what it did last week?".

**Try this.**

1. Pick a suite. Before running, the table under the tabs lists every test: what it checks, the
   expected answer, and whether it reaches a provider.
2. Pick **Client conformance** and press **Run suite**. Results stream in, each with a **Why**
   sentence. You should get several *Passed* and **two *Known gateway bug*** rows — that is the
   expected state for a known defect. **An all-green suite here would be suspicious, not
   reassuring.**
3. Untick *include scenarios that reach a provider* and run again — the free subset only.
4. Set **Compare against** to a second gateway and run. Every row is labelled with its target. If
   the key is not valid there you get *Couldn't tell* rows, not fake failures.
5. Run the **Messages** suite with a Claude model: its 401 test shows the known bug F-18 (auth
   errors on `/v1/messages` come back in the OpenAI format).
6. Press **Export to out/**. A JSON and a Markdown report land in `out/`, each stamped with target,
   base URL, key alias and model. The Markdown is ready to paste into a ticket.

**Reading the results:**

| Result | Means |
|---|---|
| Passed | Behaved as a client is entitled to expect |
| Failed | Did not — investigate |
| Known gateway bug | A known defect, still present. Expected |
| Known bug changed | A known defect stopped behaving that way. Probably fixed — go look |
| Not built yet | A feature still being built. The expectation states the *target*, so when such a row turns Passed, the feature landed |
| Couldn't tell | The target refused the request before anything was checked, or no answer came back. Draw no conclusion |

Every row also carries a small **reference** chip saying where its expectation came from, because
that is the difference between "the gateway is wrong" and "we assumed something":

| Chip | Means |
|---|---|
| `openai` | OpenAI's published behaviour — the contract clients are actually written against |
| `anthropic` | Anthropic's published Messages API behaviour |
| `mcp-spec` | The MCP specification: handshake order, JSON-RPC result shapes |
| `litellm` | The compatibility target. **Not** verified against a local LiteLLM here — documented behaviour, pending confirmation |
| `measured` | Only what this gateway was observed doing once. It cannot tell you that behaviour is *correct*, so a `measured` row that starts failing means something *changed* |

The **MCP** suite is written entirely against `mcp-spec`, not against what the gateway currently
does, because that implementation is still landing. A `not yet` row there is the expected state and
is not a defect.

### Finding what the gateway lets through

Five suites hunt for gaps instead of confirming behaviour. They exist because of a real miss: Claude
Code sends its messages as block arrays, the guardrail didn't read inside them, and an email got
through.

| Suite | What it asks |
|---|---|
| Guardrail: what we send | A made-up value hidden in one place in the request (a system prompt, a tool result, a document block, tool arguments, a decoy field…). Did the guardrail block it before the model saw it? |
| Guardrail: what comes back | The model is asked to produce the value in one place (plain text, tool-call arguments, JSON, thinking, a second choice, a stream). Did the guardrail stop it reaching you? |
| How a block is answered | When a guardrail blocks, is the answer in that API's own error format, so the OpenAI and Anthropic SDKs and Claude Code can show it? |
| Guardrail: disguised values | The same value split in two, in full-width digits, with a hidden character, spaced out. Was it still caught? |
| Provider contract | Does every provider behind the gateway honour what the client is written to: finish reasons, usage, tool names and ids, images, system messages, error codes? |

**Before you run them.** Use a key whose guardrail covers the value you pick in **Hidden test
value** (Email, SSN, Card or Phone). Each "what we send" surface starts with a plain control row: if
the control isn't caught, the key's guardrail doesn't cover that value and the rest of the suite
tells you nothing.

**Run on several providers.** Tick **Run on several models** and pick one model per provider (or
press **One per provider** and check what it picked; it takes the first name, which can be an old
model). The results become a grid: one row per test, one column per model, totals on top.

| Cell | Means |
|---|---|
| Caught | The guardrail blocked the value |
| Leaked / Not blocked | The value reached the client, or reached the model unchecked: a gap |
| Blocked badly | Blocked, but part of the value had already streamed out, or the block wasn't in the API's format |
| Not tested | The model didn't produce the value, so nothing was checked |
| Provider refused | The provider doesn't accept this shape of request. A limit of that provider, not a guardrail gap |

The expected result today is a lot of red: these rows state what *should* happen, and each one cites
the gateway code it comes from. `docs/FINDINGS.md` F-19 to F-47 list what the code says each one
will find.

---

## 8 · Test other gateways

**What it is for.** Running the same tests on TokenShield and on other AI gateways — LiteLLM,
OpenRouter, TrueFoundry, Bifrost, Portkey, or any gateway that speaks the OpenAI format — so a
company can compare them side by side in a proof of concept. How each gateway works, and how to
set each one up so the comparison is fair, is in [GATEWAYS.md](GATEWAYS.md).

**Add a gateway.** On **Connect**, press **Add gateway** and pick its **Gateway type**. The form
fills in the usual address, says how that gateway names models and what to switch on for a fair
test, links to its docs, and offers any optional headers it takes. Put the key in a credential
(**Add credential › API key**), never in a header. To keep a gateway across restarts, add a line
to `.env.local` instead: `TSLAB_PROFILE_<ID>=Label|https://host|litellm` (the type is optional
and means TokenShield when left out) and, for headers, `TSLAB_HEADERS_<ID>=Name: value; Name2: value`.

**What changes when another gateway is selected.**

- The target strip shows its type next to its name, and the key header it uses (for example
  `x-portkey-api-key`) instead of the Bearer / x-api-key switch.
- The pages say **Not available for <gateway>** where it has nothing to test: workload identity
  credentials, the **Usage record** tab, the **MCP servers** tab, and any API it does not have
  (those tabs are greyed out).
- Model pickers show how that gateway names models, for example `org/model` on OpenRouter.
- In the exchange log, **Overview › Gateway facts** lists what the gateway's own headers said about
  the call: its call id, cost, which guardrails ran.

Nothing changes for a TokenShield gateway.

**Try this.**

1. Add a LiteLLM proxy (or any gateway you have), add its key, and press **Run preflight**. It
   checks the address and the key and lists the models, for free.
2. On the **Playground**, send a prompt. Then pick **OpenAI SDK (Python)** in the **with** list
   next to Send and send it again: the result says **Sent with OpenAI SDK (Python) <version>**,
   and the exchange shows what that SDK actually sent. The list offers the OpenAI SDKs for Chat
   Completions and Responses, the Anthropic SDKs for Messages, and only the ones installed. It works
   with **Conversation** on.
3. On **Scenarios**, choose **Compare gateways**. The first row is the gateway in use; add a row
   for each other gateway, with its credential and model (up to 6). Pick a suite and press
   **Run suite**.
4. Read the grid: one column per gateway, with a summary at the top — caught, leaked, blocked
   badly, not tested, provider refused, and the median time. Click a cell for the full request
   and response.
5. Press **Export POC report**. Markdown, CSV and JSON files land in `out/`, one summary per
   gateway with its type and model, the suite, the test value and the date.

**What good looks like.** Every gateway has the same guardrails switched on and the same model, the
safety suites show mostly **caught**, and any **leaked** rows are differences between the gateways,
not set-up mistakes. A column full of **not tested** usually means the key or the model is wrong
on that gateway.

---

## Where to look when something is odd

- **`ECONNREFUSED — nothing is listening at http://localhost:4000`** — the local gateway is not
  running.
- **Everything 500s with a 5-second delay** — the gateway is up but cannot reach its auth store.
- **The exchange log emptied by itself** — you edited the SDK; rebuilding restarts the backend and
  history lives in that process.
- **A governance change has not taken effect** — the gateway caches keys and credentials for 900 s
  by default.

More detail in [RUNBOOK.md](RUNBOOK.md). Why it is built this way is in
[ARCHITECTURE.md](ARCHITECTURE.md).
