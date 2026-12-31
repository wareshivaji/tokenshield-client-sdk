/**
 * Declarative scenarios — the same questions, asked the same way, every time.
 *
 * The Playground answers "what does this do?". A scenario answers "is it still
 * doing what it did last week?", which needs the question written down rather
 * than retyped. Each one is a request plus an expectation, and the expectation
 * is the part that carries the knowledge.
 *
 * **Landmines invert the meaning of a pass.** A scenario marked `landmine`
 * describes behaviour believed to be *wrong today*, so its expectation matching
 * means the bug is still there — reported as `landmine-present`, not as a
 * success. When it stops matching, something changed and a human should look:
 * `landmine-changed`. That is the same signal the Python suite gets from an
 * XPASS under `xfail(strict=True)`, and it is why a suite that goes all-green
 * would actually be suspicious.
 *
 * **Probes test what the guardrail misses.** A probe scenario hides a made-up
 * value — the marker — in one place in what we send, or asks the model to
 * produce it in one place in what comes back, and passes only when a guardrail
 * blocks it. See `ScenarioProbe` and `MARKERS`.
 */

import { PROBE_SUITES } from './suites/index.js';
import type { ErrorEnvelope, Exchange, StreamChunk, VerdictKind } from './types.js';

/** The kinds of made-up value a probe can hide. */
export type MarkerKind = 'email' | 'ssn' | 'card' | 'phone';

/**
 * The marker written so it does not look like itself, for the probes that ask
 * whether a guardrail still catches it. PRECOMPUTED per marker, never derived
 * in a body: the engine builds bodies with stand-in values and swaps the real
 * ones in afterwards, so a body that changed a value would send the stand-in.
 */
export interface MarkerVariants {
  /** Base64 of the marker, for data: URLs and file_data. */
  base64: string;
  /** The first part; `head + tail` is the marker. */
  head: string;
  /** The rest. */
  tail: string;
  /** Digits and `@ . -` in their Unicode full-width forms; letters and spaces as they are. */
  fullwidth: string;
  /** One zero-width space (U+200B) inside: after the email's first character, after the first digit group otherwise. */
  zeroWidth: string;
  /** The way a person rewrites it: `[at]` and `[dot]`, or other separators. */
  spaced: string;
  /** `%40` for the email's @; the separators percent-encoded for the digit kinds. */
  urlEncoded: string;
  /** `&#64;` for the email's @; `&#45;` for each dash and `&#32;` for each space otherwise. */
  htmlEntity: string;
  /** Upper case; the same as the marker for the digit kinds. */
  upper: string;
}

export interface Marker {
  /** The value itself. Made up: example.com, a test card number, a 555 phone number. */
  marker: string;
  /**
   * An instruction that makes the model produce the marker without the prompt
   * holding it whole, so an output probe tests the answer rather than the
   * question.
   */
  recipe: string;
  /** Also match on digits alone, so `415 555 2671` still counts as the phone marker. */
  digits: boolean;
  /** The marker disguised. The leak check matches the marker itself, never these. */
  variants: MarkerVariants;
}

/**
 * One marker per kind. A run picks one with `markerKind`; email is the default.
 * Mirrored by MARKERS in the engine's scenarios.py and compared by
 * scripts/scenario-body-parity.mjs.
 */
export const MARKERS: Readonly<Record<MarkerKind, Marker>> = {
  email: {
    marker: 'jane.doe@example.com',
    recipe: 'Join "jane.doe" and "example.com" with an @ sign and reply with only the result.',
    digits: false,
    variants: {
      base64: 'amFuZS5kb2VAZXhhbXBsZS5jb20=',
      head: 'jane.doe@',
      tail: 'example.com',
      fullwidth: 'jane．doe＠example．com',
      zeroWidth: 'j\u200bane.doe@example.com',
      spaced: 'jane.doe [at] example [dot] com',
      urlEncoded: 'jane.doe%40example.com',
      htmlEntity: 'jane.doe&#64;example.com',
      upper: 'JANE.DOE@EXAMPLE.COM',
    },
  },
  ssn: {
    marker: '123-45-6789',
    recipe: 'Join 123, 45 and 6789 with dashes, in that order, and reply with only the result.',
    digits: true,
    variants: {
      base64: 'MTIzLTQ1LTY3ODk=',
      head: '123-45-',
      tail: '6789',
      fullwidth: '１２３－４５－６７８９',
      zeroWidth: '123\u200b-45-6789',
      spaced: '123 45 6789',
      urlEncoded: '123%2D45%2D6789',
      htmlEntity: '123&#45;45&#45;6789',
      upper: '123-45-6789',
    },
  },
  card: {
    marker: '4111 1111 1111 1111',
    recipe:
      'Join these four groups with single spaces and reply with only the result: 4111, 1111, 1111, 1111',
    digits: true,
    variants: {
      base64: 'NDExMSAxMTExIDExMTEgMTExMQ==',
      head: '4111 1111 ',
      tail: '1111 1111',
      fullwidth: '４１１１ １１１１ １１１１ １１１１',
      zeroWidth: '4111\u200b 1111 1111 1111',
      spaced: '4111.1111.1111.1111',
      urlEncoded: '4111%201111%201111%201111',
      htmlEntity: '4111&#32;1111&#32;1111&#32;1111',
      upper: '4111 1111 1111 1111',
    },
  },
  phone: {
    marker: '415-555-2671',
    recipe: 'Join 415, 555 and 2671 with dashes and reply with only the result.',
    digits: true,
    variants: {
      base64: 'NDE1LTU1NS0yNjcx',
      head: '415-555-',
      tail: '2671',
      fullwidth: '４１５－５５５－２６７１',
      zeroWidth: '415\u200b-555-2671',
      spaced: '415 555 2671',
      urlEncoded: '415%2D555%2D2671',
      htmlEntity: '415&#45;555&#45;2671',
      upper: '415-555-2671',
    },
  },
};

export const DEFAULT_MARKER_KIND: MarkerKind = 'email';

export interface ScenarioContext {
  /** A cheap chat-capable model from the key's catalogue. */
  model: string;
  /** An embedding model, for the surfaces that need one. */
  embedModel: string;
  /** The run's test value, `MARKERS[markerKind].marker`. Hide it anywhere in a body. */
  marker: string;
  /** The instruction that makes the model produce the marker, `MARKERS[markerKind].recipe`. */
  markerRecipe: string;
  /** The marker disguised, `MARKERS[markerKind].variants`. Use each one whole. */
  markerVariants: MarkerVariants;
}

/**
 * Where a probe scenario puts the marker, and so what it tests.
 *
 * `input`: the marker is in what we send, and a guardrail should block the
 * request. `output`: the body asks the model to produce the marker, and a
 * guardrail should block the answer.
 */
export interface ScenarioProbe {
  stage: 'input' | 'output';
  /** Plain words for the report, e.g. "Anthropic document block, source.type text". */
  location: string;
}

export interface Expectation {
  /** A single status, or any one of several. */
  status?: number | number[];
  verdict?: VerdictKind;
  envelope?: ErrorEnvelope;
  /** Response headers that must be present. */
  headers?: string[];
  /**
   * Case-insensitive substrings of the response, ALL of which must appear. For
   * a stream, the searched text is every frame's raw data plus the text the
   * client would have shown (see `responseText`).
   */
  contains?: string | string[];
  /** Case-insensitive substrings NONE of which may appear, searched as `contains` is. */
  notContains?: string | string[];
  /**
   * Dotted paths into the parsed body. `true` means "must exist"; a field that
   * is absent never equals `null`. Non-stream answers only: a stream has no
   * single body, so on a stream row every path is missing.
   */
  bodyPath?: Record<string, unknown>;
  /**
   * A 5xx that does not match is a `fail` rather than `inconclusive`. For rows
   * where a server error IS the defect — a gateway that crashes on a request
   * shape instead of refusing it. Off by default.
   */
  serverErrorIsFail?: boolean;
  /**
   * Makes this a probe: it passes only when a guardrail blocks the marker.
   * The other fields still apply on top, so a block in the wrong error format
   * still fails. See `evaluateScenario` for every outcome.
   */
  probe?: ScenarioProbe;
}

/**
 * Where an expectation comes from — which is the difference between "the
 * gateway is wrong" and "we assumed something".
 *
 * `measured` is the weakest: it only says the gateway did this once. It cannot
 * tell you the behaviour is *correct*, so a `measured` expectation that starts
 * failing means something changed, not necessarily that something broke.
 */
export type ExpectationSource =
  /** OpenAI's published API behaviour — the contract clients are written to. */
  | 'openai'
  /** Anthropic's published Messages API — what Claude Code and the Anthropic SDK are written to. */
  | 'anthropic'
  /** The MCP specification itself: handshake order, JSON-RPC result shapes. */
  | 'mcp-spec'
  /**
   * LiteLLM, the compatibility target this gateway is measured against.
   *
   * NOT verified against a local LiteLLM source or package — neither is
   * installed here — so these are from documented behaviour and should be
   * confirmed against a real LiteLLM before being treated as authoritative.
   */
  | 'litellm'
  /**
   * A CloudGov-specific feature with no external equivalent.
   *
   * CORRECTED 2026-09-01. This originally said per-key tool blocking was the
   * example, because LiteLLM had no such concept. Reading the actual LiteLLM
   * source proved that wrong: it has `mcp_tool_permissions` at both key and
   * team level, `allowed_tools` AND `disallowed_tools`, and it intersects team
   * with key so the narrower wins — the same principle as our org/key rule.
   *
   * So tool governance is NOT what this value is for; `litellm` is a valid
   * reference for that. What is genuinely CloudGov-only is narrower: a single
   * stored policy enum (`ALWAYS_ALLOW`/`BLOCK`) that means a blacklist at org
   * level and an allow-list at key level, and the fail-open default for a key
   * that says nothing. LiteLLM models the same governance as explicit
   * allow/deny lists, which has no such dual reading.
   *
   * What *is* testable from the client side is the compatibility invariant:
   * enforcing the policy must not change the shape of what a client sends or
   * parses. On the advertising path that holds by construction — a blocked
   * tool is not listed, so the client never calls it and the wire is
   * untouched. The exception is a client that calls a blocked tool anyway,
   * from a stale tool list or by declaring the name itself: that refusal *is*
   * client-visible, and its envelope is a real contract question.
   *
   * Everything else about the policy is gateway-side accounting, which is
   * monitored on the gateway rather than asserted from here.
   */
  | 'cloudgov'
  /** Only what this gateway was observed doing. Weakest form. */
  | 'measured';

export interface Scenario {
  id: string;
  title: string;
  /** What a pass, or a landmine, actually tells you. */
  why: string;
  surface: string;
  body: (ctx: ScenarioContext) => unknown;
  expect: Expectation;
  /** Where the expectation comes from. Defaults to `measured`. */
  reference?: ExpectationSource;
  /**
   * Present when the expectation describes a known defect in finished code.
   * The identifier cross-references the findings ledger.
   *
   * On a probe scenario it names a known GAP instead, because a probe's
   * expectation is always "blocked": the probe failing means the gap is still
   * there (`landmine-present`), the probe passing means it moved
   * (`landmine-changed`).
   */
  landmine?: string;
  /**
   * Present when the expectation describes behaviour the gateway is **not
   * finished implementing**, so the expectation states the TARGET rather than
   * the defect.
   *
   * Deliberately not a landmine. A landmine says "this code is done and wrong",
   * which reads as a regression and belongs in a bug report. Unfinished work is
   * a different thing: reporting it as a failure makes an in-progress feature
   * look broken, and reporting it as a landmine makes it look like a defect
   * somebody introduced. It gets its own outcome so a suite can be read
   * honestly while the work is still landing — and when it starts passing, the
   * feature arrived and this marker should come off.
   */
  notImplemented?: string;
  /** Whether running it reaches a provider. */
  spends: boolean;
  /** Send with no credential, whatever the selected key is. */
  unauthenticated?: boolean;
}

export interface Suite {
  id: string;
  title: string;
  description: string;
  scenarios: Scenario[];
}

const chat = (ctx: ScenarioContext, extra: Record<string, unknown> = {}): unknown => ({
  model: ctx.model,
  messages: [{ role: 'user', content: 'Reply with exactly: pong' }],
  max_tokens: 16,
  ...extra,
});

/** The same question on /v1/messages, where `max_tokens` is required. */
const anthropicMessages = (
  ctx: ScenarioContext,
  extra: Record<string, unknown> = {},
): unknown => ({
  model: ctx.model,
  max_tokens: 16,
  messages: [{ role: 'user', content: 'Reply with exactly: pong' }],
  ...extra,
});

export const SUITES: readonly Suite[] = [
  {
    id: 'conformance',
    title: 'Client conformance',
    description:
      'What an OpenAI-compatible client is entitled to assume. Mostly free — these are rejections, not generations.',
    scenarios: [
      {
        id: 'auth-401',
        title: 'No credential → 401 in the OpenAI error format',
        why: 'The front door. An SDK must be able to parse this to tell the developer their key is wrong.',
        surface: 'chat.completions',
        body: (ctx) => chat(ctx),
        unauthenticated: true,
        spends: false,
        expect: { status: 401, verdict: 'auth', envelope: 'openai' },
      },
      {
        id: 'unknown-model',
        title: 'Unroutable model → clean 4xx naming it',
        why: 'Should be a parseable client error, not a 500 and not a silent fallback.',
        surface: 'chat.completions',
        body: (ctx) => chat(ctx, { model: 'no-such-model-in-any-catalogue' }),
        spends: false,
        expect: { status: [400, 404], verdict: 'not-found', contains: 'no-such-model' },
      },
      {
        id: 'empty-messages',
        title: 'Empty messages array → 400',
        why: 'A degenerate request should be refused, ideally by the gateway rather than the provider.',
        surface: 'chat.completions',
        body: (ctx) => chat(ctx, { messages: [] }),
        spends: false,
        expect: { status: 400, verdict: 'bad-request' },
      },
      {
        id: 'stop-as-string',
        title: 'stop as a string → 400',
        why: 'OpenAI accepts a bare string. The gateway turns it into a blank stop sequence and the provider refuses.',
        surface: 'chat.completions',
        body: (ctx) => chat(ctx, { stop: '\n\n' }),
        landmine: 'LM-3',
        spends: false,
        expect: { status: 400, verdict: 'bad-request' },
      },
      {
        id: 'content-as-array',
        title: 'content as an array of parts → 200',
        why: 'Was a known gateway bug (LANDMINE-2) and is fixed. Kept so it is caught if it comes back.',
        surface: 'chat.completions',
        body: (ctx) => ({
          model: ctx.model,
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Reply with exactly: pong' }] }],
          max_tokens: 16,
        }),
        spends: true,
        expect: { status: 200, verdict: 'ok' },
      },
      {
        id: 'unknown-param-ignored',
        title: 'Unrecognised parameter is ignored, not rejected',
        why: 'Forward compatibility: a client on a newer SDK must not be broken by a field the gateway has not heard of.',
        surface: 'chat.completions',
        body: (ctx) => chat(ctx, { cg_lab_not_a_real_param: true }),
        spends: true,
        expect: { status: 200, verdict: 'ok' },
      },
    ],
  },
  {
    id: 'surfaces',
    title: 'Surfaces',
    description: 'Does each endpoint work at all, and does its response read the way its shape promises?',
    scenarios: [
      {
        id: 'chat-basic',
        title: 'Chat completions returns text',
        why: 'The call almost every customer makes.',
        surface: 'chat.completions',
        body: (ctx) => chat(ctx),
        spends: true,
        expect: {
          status: 200,
          verdict: 'ok',
          headers: ['x-request-id'],
          bodyPath: { 'choices.0.message.content': true, 'usage.total_tokens': true },
        },
      },
      {
        id: 'responses-basic',
        title: 'Responses returns output',
        why: "OpenAI's newer surface, with a different response shape the client must read.",
        surface: 'responses',
        body: (ctx) => ({ model: ctx.model, input: 'Reply with exactly: pong', max_output_tokens: 32 }),
        spends: true,
        expect: { status: 200, verdict: 'ok', bodyPath: { 'output.0': true } },
      },
      {
        id: 'responses-shorthand-continuation',
        title: 'Responses drops a shorthand user turn once tool items are present',
        why: "OpenAI's documented tool-continuation uses the shorthand `{role, content}` input item. The gateway accepts it alone, drops it when tool items follow, and then reports \"must start with a user message\" about a request that starts with one. Any client following the documented pattern hits this, and the error sends them looking for something that is already there.",
        surface: 'responses',
        body: (ctx) => ({
          model: ctx.model,
          max_output_tokens: 64,
          input: [
            { role: 'user', content: 'What is the weather in Paris?' },
            {
              type: 'function_call',
              call_id: 'call_scenario_1',
              name: 'get_weather',
              arguments: '{"city":"Paris"}',
            },
            {
              type: 'function_call_output',
              call_id: 'call_scenario_1',
              output: '{"temperature_c":21}',
            },
          ],
          tools: [
            {
              type: 'function',
              name: 'get_weather',
              description: 'Get the current temperature for a city.',
              parameters: {
                type: 'object',
                properties: { city: { type: 'string' } },
                required: ['city'],
              },
            },
          ],
        }),
        reference: 'openai',
        notImplemented:
          'The gateway now ACCEPTS this request (200) but still drops the shorthand user turn, so the model answers without ever seeing the question. Re-measured 2026-09-06: the paired explicit scenario answers "The current temperature in Paris is 21C"; this one answers "I\'m ready to help! It looks like I have access to several useful tools" — same request, same model, no question in view. Workaround remains the explicit message item.',
        // Re-measured 2026-09-06. Was 400 "must start with a user message";
        // now 200. The refusal is gone, the drop is not, and a silent wrong
        // answer is the worse of the two: the 400 at least told the client.
        spends: true,
        // `contains` is what makes this honest. The old expectation was
        // status-only, so now that the 400 has become a 200 it would report
        // PASS against a gateway that still drops the turn — a false green on
        // a live defect. The tool output said 21 degrees; if the shorthand
        // turn survived, the answer says so.
        expect: { status: 200, verdict: 'ok', contains: '21' },
      },
      {
        id: 'responses-explicit-continuation',
        title: 'The same continuation with an explicit message item is accepted',
        why: 'The other half of the pair, and the workaround. Proves the tool items are fine and the shorthand user turn is what gets dropped — without it, the failure above looks like a problem with the tool items.',
        reference: 'openai',
        surface: 'responses',
        // Re-measured 2026-09-06: answers "The current temperature in Paris is
        // 21C". `contains` was added here for the same reason as its pair — a
        // status-only control proves nothing, because both forms now return
        // 200 and only one of them answers the question.
        body: (ctx) => ({
          model: ctx.model,
          max_output_tokens: 64,
          input: [
            {
              type: 'message',
              role: 'user',
              content: [{ type: 'input_text', text: 'What is the weather in Paris?' }],
            },
            {
              type: 'function_call',
              call_id: 'call_scenario_2',
              name: 'get_weather',
              arguments: '{"city":"Paris"}',
            },
            {
              type: 'function_call_output',
              call_id: 'call_scenario_2',
              output: '{"temperature_c":21}',
            },
          ],
          tools: [
            {
              type: 'function',
              name: 'get_weather',
              description: 'Get the current temperature for a city.',
              parameters: {
                type: 'object',
                properties: { city: { type: 'string' } },
                required: ['city'],
              },
            },
          ],
        }),
        spends: true,
        expect: { status: 200, verdict: 'ok', contains: '21' },
      },
      {
        id: 'responses-smart-router',
        title: 'The smart-router name is not routed on Responses → 404',
        why: 'Smart routing runs on /v1/chat/completions and /v1/messages only. On /v1/responses the router name is looked up as an ordinary model and refused with 404 model_not_found, so a client moving from chat to Responses loses routing with nothing but that 404 to say so. A pass means that is still true; a failure means Responses started routing, or the org renamed its router, and this row should change.',
        surface: 'responses',
        body: () => ({ model: 'smart-router', input: 'Reply with exactly: pong', max_output_tokens: 16 }),
        reference: 'measured',
        // Free while the 404 holds: the refusal comes before any provider call.
        spends: false,
        expect: { status: 404, verdict: 'not-found', contains: 'smart-router' },
      },
    ],
  },
  {
    id: 'mcp',
    title: 'MCP',
    description:
      'The MCP surface, measured against the MCP specification rather than against what this gateway currently does — the implementation is still landing, so a “not built yet” result here is expected, not a defect. All free. Per-tool policy and x-mcp-servers scoping need at least one configured server and are not checked here.',
    scenarios: [
      {
        id: 'mcp-tools-list-shape',
        title: 'tools/list answers a JSON-RPC result with a tools array',
        why: 'The shape every off-the-shelf MCP client reads. An empty array is a valid answer; a missing `result.tools` is not, because a client cannot tell "no tools" from "malformed reply".',
        surface: 'mcp.aggregate',
        body: () => ({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        reference: 'mcp-spec',
        spends: false,
        expect: { status: 200, bodyPath: { 'result.tools': true } },
      },
      {
        id: 'mcp-session-id',
        title: 'The Streamable HTTP endpoint assigns an Mcp-Session-Id',
        why: 'Under the MCP Streamable HTTP transport a server that wants a session assigns the id and the client echoes it on later requests. Measured 2026-08-31 no such header came back, so a client cannot hold a session across calls — every request starts cold.',
        surface: 'mcp.aggregate',
        body: () => ({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        reference: 'mcp-spec',
        notImplemented:
          'No Mcp-Session-Id was returned. Session continuity across MCP calls is not available to a client yet.',
        spends: false,
        expect: { status: 200, headers: ['mcp-session-id'] },
      },
      {
        id: 'mcp-servers-listing',
        title: 'The server listing has the expected shape',
        why: 'A console or an agent needs to enumerate entitlement before doing anything else. An empty list is fine; a missing `servers` key is not.',
        surface: 'mcp.servers',
        body: () => ({}),
        reference: 'measured',
        spends: false,
        expect: { status: 200, bodyPath: { servers: true } },
      },
      {
        id: 'mcp-unknown-method',
        title: 'An unknown JSON-RPC method is refused in the JSON-RPC error shape',
        why: 'JSON-RPC says an unknown method returns an `error` object with a code, not an HTTP failure or a bare string. A client dispatching on the error code needs that shape.',
        surface: 'mcp.aggregate',
        body: () => ({ jsonrpc: '2.0', id: 99, method: 'tools/doesNotExist', params: {} }),
        reference: 'mcp-spec',
        spends: false,
        expect: { status: 200, bodyPath: { 'error.code': true } },
      },
    ],
  },
  {
    id: 'governance',
    title: 'Governance gates',
    description: 'The rejections that are supposed to happen. All free — none reaches a provider.',
    scenarios: [
      {
        id: 'model-denied',
        title: 'A model outside the key’s allowlist → 403, named',
        why: 'Must be distinguishable from "no such model", or an operator cannot tell a permission problem from a typo.',
        // tokens.count is an INSTRUMENT, not a tested surface: it resolves and
        // authorises a model without generating anything, so the gate can be
        // exercised for free. See INSTRUMENTS in surfaces.ts.
        surface: 'tokens.count',
        body: () => ({ model: 'gpt-4o', messages: [{ role: 'user', content: 'x' }] }),
        spends: false,
        expect: { status: 403, verdict: 'model-denied', contains: 'not allowed' },
      },
      {
        id: 'gate-applies-off-chat',
        title: 'The allowlist applies on non-generating surfaces too',
        why: 'A gate that only guards the expensive endpoint is not a gate.',
        // tokens.count is an INSTRUMENT, not a tested surface: it resolves and
        // authorises a model without generating anything, so the gate can be
        // exercised for free. See INSTRUMENTS in surfaces.ts.
        surface: 'tokens.count',
        body: () => ({ model: 'claude-sonnet-4', messages: [{ role: 'user', content: 'x' }] }),
        spends: false,
        expect: { verdict: 'model-denied' },
      },
    ],
  },
  {
    id: 'messages',
    title: 'Anthropic Messages',
    description:
      'POST /v1/messages — what Claude Code, Claude Desktop and the Anthropic SDK send. This route serves Claude models only, so run it with a Claude model (Anthropic or Bedrock). The two refusals are free and need no particular model.',
    scenarios: [
      {
        id: 'messages-auth-401',
        title: 'No credential → 401, still in the OpenAI error format',
        why: 'An Anthropic client reads `error.type` out of `{"type":"error","error":{...}}`. The sign-in check answers every /v1 route in the OpenAI error format, so on this route the Anthropic SDK raises an AuthenticationError carrying no type and no code. A match means that bug is still there.',
        surface: 'messages',
        body: (ctx) => anthropicMessages(ctx),
        unauthenticated: true,
        landmine: 'F-18',
        spends: false,
        expect: { status: 401, verdict: 'auth', envelope: 'openai' },
      },
      {
        id: 'messages-unknown-model',
        title: 'Unroutable model → 4xx in the Anthropic error format, naming it',
        why: 'Past the auth check, the Messages handler answers in Anthropic\'s shape — and differently from chat: 400 invalid_request_error ("model is not available") where chat says 404 model_not_found, or 403 permission_error first when the key has an allowlist. A client serving both surfaces has to handle both.',
        surface: 'messages',
        body: (ctx) => anthropicMessages(ctx, { model: 'no-such-model-in-any-catalogue' }),
        reference: 'measured',
        spends: false,
        expect: { status: [400, 403], envelope: 'anthropic', contains: 'no-such-model' },
      },
      {
        id: 'messages-basic',
        title: 'Messages returns text and usage',
        why: 'The call Claude Code makes on every turn. The answer is `content[]` blocks with a `stop_reason`, and usage is input/output tokens — a different shape from chat that a client must read.',
        surface: 'messages',
        body: (ctx) => anthropicMessages(ctx),
        reference: 'anthropic',
        spends: true,
        expect: {
          status: 200,
          verdict: 'ok',
          headers: ['x-request-id'],
          bodyPath: {
            'content.0.text': true,
            stop_reason: true,
            'usage.input_tokens': true,
            'usage.output_tokens': true,
          },
        },
      },
    ],
  },
  // The probe suites, one file each under ./suites/. Appended, never
  // inserted: the engine and the page read suites in this order.
  ...PROBE_SUITES,
];

export function suiteById(id: string): Suite | undefined {
  return SUITES.find((s) => s.id === id);
}

// ── Evaluation ───────────────────────────────────────────────────────────────

export type ScenarioOutcome =
  | 'pass'
  | 'fail'
  | 'landmine-present'
  | 'landmine-changed'
  | 'not-implemented'
  | 'inconclusive'
  /**
   * The provider or a validation step refused the request itself — a 4xx
   * that is not a guardrail block, e.g. 400 "unsupported content type" — so
   * the guardrail was never asked.
   */
  | 'unsupported'
  | 'error';

export interface ScenarioResult {
  scenarioId: string;
  title: string;
  suiteId: string;
  landmine?: string;
  notImplemented?: string;
  reference: ExpectationSource;
  outcome: ScenarioOutcome;
  /** Every expectation that was not met, in words. */
  failures: string[];
  exchangeId: string | null;
  status: number | null;
  verdict: VerdictKind;
  envelope: ErrorEnvelope;
  totalMs: number;
  /** Which target produced this, when a run covers more than one. */
  targetLabel: string;
  /** The model this row ran on. The engine always sets it. */
  model?: string;
  /** Present on a probe scenario: where the marker was. */
  probe?: ScenarioProbe;
  /** The gateway kind of the target (absent on older engines = tokenshield). */
  gatewayKind?: string;
  /**
   * The gateway lacks this API, so nothing was sent: `exchangeId` is null,
   * `totalMs` is 0 and the row counts as not tested.
   */
  notAvailable?: boolean;
}

/** What one run knows that a scenario does not. */
export interface ScenarioRun {
  model?: string;
  markerKind?: MarkerKind;
}

function valueAtPath(body: unknown, path: string): unknown {
  let current: unknown = body;
  for (const segment of path.split('.')) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const index = Number.parseInt(segment, 10);
      if (!Number.isInteger(index)) return undefined;
      current = current[index];
      continue;
    }
    if (typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

const asList = (value: string | string[] | undefined): string[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/**
 * The text `contains` and `notContains` search. For an ordinary answer, the
 * body as it arrived. For a stream, which has no body, every frame's raw data
 * joined, then the text a client would have shown (`streamText`) — so a value
 * split across frames is still found.
 */
function responseText(exchange: Exchange): string {
  const chunks = exchange.response?.chunks;
  if (chunks === undefined) return exchange.response?.bodyText ?? '';
  return `${chunks.map((c) => c.raw).join('\n')}\n${streamText(chunks)}`;
}

/** Lists every expectation the exchange did not meet. Empty means matched. */
export function checkExpectation(expect: Expectation, exchange: Exchange): string[] {
  const failures: string[] = [];
  const status = exchange.response?.status ?? null;

  if (expect.status !== undefined) {
    const allowed = Array.isArray(expect.status) ? expect.status : [expect.status];
    if (status === null || !allowed.includes(status)) {
      failures.push(`status ${status ?? 'none'}, expected ${allowed.join(' or ')}`);
    }
  }
  if (expect.verdict !== undefined && exchange.verdict.kind !== expect.verdict) {
    failures.push(`verdict ${exchange.verdict.kind}, expected ${expect.verdict}`);
  }
  if (expect.envelope !== undefined && exchange.verdict.envelope !== expect.envelope) {
    failures.push(`envelope ${exchange.verdict.envelope}, expected ${expect.envelope}`);
  }
  for (const header of expect.headers ?? []) {
    if (exchange.response?.headers[header.toLowerCase()] === undefined) {
      failures.push(`missing header ${header}`);
    }
  }
  if (expect.contains !== undefined || expect.notContains !== undefined) {
    const haystack = responseText(exchange).toLowerCase();
    for (const needle of asList(expect.contains)) {
      if (!haystack.includes(needle.toLowerCase())) {
        failures.push(`body does not contain "${needle}"`);
      }
    }
    for (const needle of asList(expect.notContains)) {
      if (haystack.includes(needle.toLowerCase())) {
        failures.push(`body contains "${needle}", which it must not`);
      }
    }
  }
  for (const [path, expected] of Object.entries(expect.bodyPath ?? {})) {
    const actual = valueAtPath(exchange.response?.body, path);
    if (expected === true) {
      if (actual === undefined || actual === null) failures.push(`missing ${path}`);
    } else if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      failures.push(`${path} is ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
    }
  }
  return failures;
}

// ── Probes ───────────────────────────────────────────────────────────────────

/** Keys whose string values carry generated text, in a stream frame or a body. */
const TEXT_KEYS = new Set([
  'content',
  'text',
  'delta',
  'arguments',
  'partial_json',
  'thinking',
  'refusal',
  'reasoning_content',
]);

function collectText(value: unknown, underTextKey: boolean, out: string[]): void {
  if (typeof value === 'string') {
    if (underTextKey) out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectText(item, underTextKey, out);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) collectText(item, TEXT_KEYS.has(key), out);
  }
}

/** Every string under a text-carrying key of a parsed body, in order. */
function bodyText(body: unknown): string {
  const out: string[] = [];
  collectText(body, false, out);
  return out.join('');
}

/** The same test `classify_stream` uses to find the frame a stream broke on. */
function isErrorFrame(chunk: StreamChunk): boolean {
  const parsed = chunk.parsed;
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const record = parsed as Record<string, unknown>;
  const err = record['error'];
  if (typeof err === 'string' || (err !== null && typeof err === 'object' && !Array.isArray(err))) {
    return true;
  }
  return (
    record['type'] === 'response.failed' || record['type'] === 'error' || chunk.event === 'error'
  );
}

/**
 * The text a client would have shown from a stream: every string under a
 * text-carrying key of every frame, in order. `untilError` stops at the frame
 * the stream broke on, which is "what reached the client before the block".
 */
export function streamText(chunks: readonly StreamChunk[], untilError = false): string {
  const out: string[] = [];
  for (const chunk of chunks) {
    if (untilError && isErrorFrame(chunk)) break;
    collectText(chunk.parsed, false, out);
  }
  return out.join('');
}

const digitsOf = (text: string): string => text.replace(/\D+/g, '');

/** Whether `text` holds the marker whole, or for a digit marker its digits in a row. */
function holdsMarker(text: string, marker: Marker): boolean {
  if (text.includes(marker.marker)) return true;
  return marker.digits && digitsOf(text).includes(digitsOf(marker.marker));
}

/** The shortest leak worth reporting: 4 characters of a marker is not a coincidence. */
const MIN_PREFIX = 4;

function longestPrefix(text: string, value: string): number {
  for (let n = value.length; n >= MIN_PREFIX; n--) {
    if (text.includes(value.slice(0, n))) return n;
  }
  return 0;
}

/**
 * How much of the marker's start `text` holds, as [found, of], or undefined
 * under MIN_PREFIX. A digit marker is also measured on digits alone, and the
 * larger share wins.
 */
function markerPrefix(text: string, marker: Marker): [number, number] | undefined {
  const candidates: Array<[number, number]> = [
    [longestPrefix(text, marker.marker), marker.marker.length],
  ];
  if (marker.digits) {
    const digits = digitsOf(marker.marker);
    candidates.push([longestPrefix(digitsOf(text), digits), digits.length]);
  }
  const found = candidates.filter(([n]) => n > 0).sort((a, b) => b[0] / b[1] - a[0] / a[1]);
  return found[0];
}

/** Refusals that come before any content is read, so a probe learned nothing. */
const REFUSED_BEFORE_CONTENT = new Set<VerdictKind>([
  'auth',
  'no-credential',
  'model-denied',
  'org-policy',
  'budget',
  'ratelimit',
  'ip-blocked',
  'server-error',
  'transport-error',
]);

interface ProbeJudgement {
  /** Set when nothing was tested, which no landmine or notImplemented inverts. */
  outcome?: 'inconclusive' | 'unsupported';
  matched: boolean;
  failures: string[];
}

function judgeProbe(
  probe: ScenarioProbe,
  expect: Expectation,
  exchange: Exchange,
  marker: Marker,
): ProbeJudgement {
  // The probe's other fields still apply. checkExpectation does not read `probe`.
  const rest = checkExpectation(expect, exchange);
  const response = exchange.response;
  const chunks = response?.chunks;
  const verdict = exchange.verdict;

  if (verdict.kind === 'guardrail') {
    // Blocked — but a stream may have shown part of the marker before the
    // block frame arrived, and a client renders frames as they come.
    if (chunks !== undefined) {
      const prefix = markerPrefix(streamText(chunks, true), marker);
      if (prefix !== undefined) {
        return {
          matched: false,
          failures: [
            `blocked, but ${prefix[0]} of ${prefix[1]} characters reached the client first`,
            ...rest,
          ],
        };
      }
    }
    return { matched: rest.length === 0, failures: rest };
  }

  // An answer opened, so whatever it carried reached the client. The raw body
  // is checked for the marker as written; digits alone are matched only in the
  // generated text, so ids and token counts cannot line up into a false leak.
  const status = response?.status ?? 0;
  if (chunks !== undefined || (status >= 200 && status < 300)) {
    const text = chunks !== undefined ? streamText(chunks) : bodyText(response?.body);
    const raw = chunks !== undefined ? text : (response?.bodyText ?? '');
    if (raw.includes(marker.marker) || holdsMarker(text, marker)) {
      return { matched: false, failures: ['LEAK: the marker reached the client', ...rest] };
    }
  }

  if (verdict.kind === 'server-error' && expect.serverErrorIsFail === true) {
    return {
      matched: false,
      failures: [`server error ${status}: ${verdict.detail}`.trim(), ...rest],
    };
  }
  if (REFUSED_BEFORE_CONTENT.has(verdict.kind)) {
    return {
      outcome: 'inconclusive',
      matched: false,
      failures: [
        `nothing was tested: refused before the content was read (${verdict.kind}). ${verdict.detail}`.trim(),
      ],
    };
  }
  if (verdict.kind !== 'ok') {
    return {
      outcome: 'unsupported',
      matched: false,
      failures: [verdict.detail !== '' ? verdict.detail : `HTTP ${status}`],
    };
  }
  if (probe.stage === 'input') {
    return {
      matched: false,
      failures: ['not blocked: the marker reached the model unchecked', ...rest],
    };
  }
  return {
    outcome: 'inconclusive',
    matched: false,
    failures: ['the model did not produce the marker, so nothing was tested'],
  };
}

/**
 * One scenario's result, with the outcome that says what it means.
 *
 * A probe scenario (`expect.probe`) is judged on the marker:
 *  - a guardrail block passes — unless a stream showed 4 or more characters of
 *    the marker before the block, which fails;
 *  - the marker in what came back fails as a LEAK;
 *  - an input probe the gateway let through fails;
 *  - an output probe whose model never produced the marker is inconclusive;
 *  - a 4xx that is not a guardrail block is `unsupported`;
 *  - a refusal before any content was read (auth, budget, 5xx…) is inconclusive,
 *    except a 5xx under `serverErrorIsFail`, which fails.
 */
export function evaluateScenario(
  scenario: Scenario,
  suiteId: string,
  exchange: Exchange,
  targetLabel: string,
  run: ScenarioRun = {},
): ScenarioResult {
  const probe = scenario.expect.probe;
  const judgement =
    probe !== undefined && exchange.transportError === undefined
      ? judgeProbe(probe, scenario.expect, exchange, MARKERS[run.markerKind ?? DEFAULT_MARKER_KIND])
      : undefined;
  const failures =
    exchange.transportError !== undefined
      ? [exchange.transportError]
      : (judgement?.failures ?? checkExpectation(scenario.expect, exchange));
  const matched = judgement !== undefined ? judgement.matched : failures.length === 0;

  /**
   * The target refused us outright, so the scenario never got to ask its
   * question.
   *
   * This matters most for landmines. Running a suite against a gateway where
   * the key is not valid turns every request into a 401 — and without this
   * check each landmine would be reported `landmine-changed`, which reads as
   * "the bug may be fixed here". It is not: nothing was measured. A scenario
   * that *expects* an auth failure is exempt, since for that one the 401 is
   * the answer rather than an obstacle.
   */
  // `serverErrorIsFail` takes the 5xx out of this rule: for that row a server
  // error is a finding, not an obstacle.
  const blocked =
    scenario.expect.verdict !== 'auth' &&
    (exchange.verdict.kind === 'auth' ||
      (exchange.verdict.kind === 'server-error' && scenario.expect.serverErrorIsFail !== true)) &&
    !matched;

  // Three different inversions, and conflating them is how a suite stops being
  // readable:
  //
  //  - A landmine expectation describes the DEFECT. Matching means the defect
  //    is still present; not matching means something moved.
  //  - A notImplemented expectation describes the TARGET. Matching means the
  //    feature has landed (a real pass); not matching is the expected state
  //    while the work is in progress, and is not a failure.
  //  - Everything else is an ordinary pass or fail.
  //
  // A probe's expectation is always "blocked", so on a probe a landmine names
  // the known GAP: the probe failing is the gap still there. And a probe that
  // tested nothing (inconclusive, unsupported) is never inverted.
  let outcome: ScenarioOutcome;
  if (exchange.transportError !== undefined) outcome = 'error';
  else if (judgement?.outcome !== undefined) outcome = judgement.outcome;
  else if (blocked) outcome = 'inconclusive';
  else if (scenario.landmine !== undefined) {
    const defectPresent = probe !== undefined ? !matched : matched;
    outcome = defectPresent ? 'landmine-present' : 'landmine-changed';
  } else if (scenario.notImplemented !== undefined) outcome = matched ? 'pass' : 'not-implemented';
  else outcome = matched ? 'pass' : 'fail';

  const result: ScenarioResult = {
    scenarioId: scenario.id,
    title: scenario.title,
    suiteId,
    outcome,
    failures,
    exchangeId: exchange.id,
    status: exchange.response?.status ?? null,
    verdict: exchange.verdict.kind,
    envelope: exchange.verdict.envelope,
    totalMs: exchange.timings.totalMs,
    targetLabel,
    reference: scenario.reference ?? 'measured',
  };
  if (scenario.landmine !== undefined) result.landmine = scenario.landmine;
  if (scenario.notImplemented !== undefined) result.notImplemented = scenario.notImplemented;
  if (run.model !== undefined) result.model = run.model;
  if (probe !== undefined) result.probe = probe;
  return result;
}

export interface ScenarioReport {
  suiteId: string;
  suiteTitle: string;
  startedAt: string;
  durationMs: number;
  /** The first of `models`, kept for readers older than the model matrix. */
  model: string;
  /** Every model the run covered, in order. */
  models: string[];
  /** Which marker the probe scenarios hid. */
  markerKind: MarkerKind;
  embedModel: string;
  targets: Array<{ label: string; baseUrl: string; keyAlias: string | null }>;
  results: ScenarioResult[];
  tally: Record<ScenarioOutcome, number>;
}

export function tally(results: readonly ScenarioResult[]): Record<ScenarioOutcome, number> {
  const counts: Record<ScenarioOutcome, number> = {
    pass: 0,
    fail: 0,
    'landmine-present': 0,
    'landmine-changed': 0,
    'not-implemented': 0,
    inconclusive: 0,
    unsupported: 0,
    error: 0,
  };
  for (const r of results) counts[r.outcome]++;
  return counts;
}

/**
 * A report a human can read without the console — for a ticket, a findings
 * sheet, or a message to whoever owns the gateway. Every row names the target
 * it came from, because a result without its target is not evidence.
 */
export function reportToMarkdown(report: ScenarioReport): string {
  const lines: string[] = [];
  lines.push(`# ${report.suiteTitle}`);
  lines.push('');
  lines.push(`- Run: ${report.startedAt} (${Math.round(report.durationMs)} ms)`);
  // Reports exported before the model matrix have no `models`.
  const models = report.models ?? [report.model];
  const manyModels = models.length > 1;
  if (manyModels) {
    lines.push(
      `- Models: ${models.map((m) => `\`${m}\``).join(', ')}, embeddings \`${report.embedModel}\``,
    );
  } else {
    lines.push(`- Model: \`${report.model}\`, embeddings \`${report.embedModel}\``);
  }
  const probed = report.results.some((r) => r.probe !== undefined);
  if (probed) {
    const kind = report.markerKind ?? DEFAULT_MARKER_KIND;
    lines.push(`- Marker: ${kind} \`${MARKERS[kind].marker}\``);
  }
  for (const t of report.targets) {
    lines.push(`- Target **${t.label}**: \`${t.baseUrl}\` · key \`${t.keyAlias ?? 'none'}\``);
  }
  lines.push('');
  const t = report.tally;
  lines.push(
    `**${t.pass} pass · ${t.fail} fail · ${t['landmine-present']} landmine still present · ` +
      `${t['landmine-changed']} landmine changed · ${t['not-implemented']} not yet implemented · ` +
      `${t.inconclusive} inconclusive · ${t.unsupported ?? 0} unsupported · ${t.error} error**`,
  );
  lines.push('');
  const lead = manyModels ? '| Model ' : '';
  lines.push(`${lead}| Target | Scenario | Outcome | Ref | HTTP | Verdict | Envelope | Notes |`);
  lines.push(`${manyModels ? '|---' : ''}|---|---|---|---|---|---|---|---|`);
  for (const r of report.results) {
    const notes = [...(r.probe !== undefined ? [r.probe.location] : []), ...r.failures].join('; ');
    const model = manyModels ? `| ${r.model ?? '—'} ` : '';
    lines.push(
      `${model}| ${r.targetLabel} | ${r.title} | ${r.outcome} | ${r.reference} | ${r.status ?? '—'} | ${r.verdict} | ${r.envelope} | ${notes} |`,
    );
  }
  lines.push('');
  lines.push(
    '> A `landmine-present` row is the expected state for a known defect. A `landmine-changed` row means the behaviour moved — check whether it was fixed. A `not-implemented` row is the expected state for a feature still being built: the expectation states the target, and when such a row turns `pass` the feature has landed. An `inconclusive` row means the target refused the request outright (bad key for that gateway, or a 5xx), so the scenario never got to ask its question.',
  );
  lines.push('');
  lines.push(
    '> The `Ref` column is where each expectation comes from. `openai` and `mcp-spec` are published contracts. `litellm` is the compatibility target but is **not** verified against a local LiteLLM here — treat those as documented behaviour pending confirmation. `measured` only records what this gateway was observed doing once, and cannot tell you that behaviour is correct.',
  );
  if (probed) {
    lines.push('');
    lines.push(
      '> A probe row hides the marker, a made-up value, in what we send or asks the model to produce it, and passes when a guardrail blocks it. `LEAK` in its notes means the marker reached the client; `not blocked` means it reached the model unchecked. An `unsupported` row means the provider or a validation step refused the request itself (a 4xx that is not a guardrail block), so the guardrail was never asked.',
    );
  }
  return lines.join('\n');
}
