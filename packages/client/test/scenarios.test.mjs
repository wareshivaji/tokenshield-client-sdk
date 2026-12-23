import {
  checkExpectation,
  evaluateScenario,
  MARKERS,
  NO_STREAM_MODES,
  readOutput,
  readUsage,
  reportToMarkdown,
  runWithSdk,
  sdkModesFor,
  SUITES,
  surfaceById,
  streamText,
  SURFACES,
  tally,
} from '../dist/index.js';
import { createSuite } from './_harness.mjs';

const { check, done } = createSuite('scenarios');

/** A minimal Exchange, only the fields the evaluator reads. */
function exchange({ status = 200, body, bodyText, headers = {}, verdict = 'ok', envelope = 'none', transportError } = {}) {
  const ex = {
    id: 'ex-1',
    profileId: 'p',
    profileLabel: 'P',
    baseUrl: 'https://x',
    keyAlias: 'K',
    authScheme: 'bearer',
    surface: 'chat.completions',
    mode: 'raw',
    request: { method: 'POST', url: 'https://x/v1/chat/completions', path: '/v1/chat/completions', headers: {} },
    timings: { startedAt: '2026-01-01T00:00:00.000Z', ttfbMs: 1, totalMs: 2 },
    gateway: {},
    verdict: { kind: verdict, envelope, detail: '' },
  };
  if (transportError !== undefined) ex.transportError = transportError;
  else ex.response = { status, statusText: '', headers, body, bodyText: bodyText ?? JSON.stringify(body ?? {}) };
  return ex;
}

// ── Expectation matching ─────────────────────────────────────────────────────

check('a met expectation yields no failures', checkExpectation({ status: 200 }, exchange({ status: 200 })), []);
check(
  'status mismatch is reported in words',
  checkExpectation({ status: 404 }, exchange({ status: 200 })),
  ['status 200, expected 404'],
);
check('a list of allowed statuses', checkExpectation({ status: [400, 404] }, exchange({ status: 404 })), []);
check(
  'verdict mismatch',
  checkExpectation({ verdict: 'budget' }, exchange({ verdict: 'ratelimit' })),
  ['verdict ratelimit, expected budget'],
);
check(
  'envelope mismatch',
  checkExpectation({ envelope: 'flat' }, exchange({ envelope: 'openai' })),
  ['envelope openai, expected flat'],
);
check(
  'a required header that is absent',
  checkExpectation({ headers: ['x-request-id'] }, exchange({})),
  ['missing header x-request-id'],
);
check(
  'a required header that is present',
  checkExpectation({ headers: ['x-request-id'] }, exchange({ headers: { 'x-request-id': 'abc' } })),
  [],
);
check(
  'contains is case-insensitive',
  checkExpectation({ contains: 'NO-SUCH-MODEL' }, exchange({ bodyText: 'unknown model: no-such-model' })),
  [],
);

// ── bodyPath, including array indices ────────────────────────────────────────

const chatBody = { choices: [{ message: { content: 'pong' } }], usage: { total_tokens: 9 } };
check(
  'a nested path that exists',
  checkExpectation({ bodyPath: { 'choices.0.message.content': true } }, exchange({ body: chatBody })),
  [],
);
check(
  'a nested path that does not',
  checkExpectation({ bodyPath: { 'choices.0.message.tool_calls': true } }, exchange({ body: chatBody })),
  ['missing choices.0.message.tool_calls'],
);
check(
  'an exact value match',
  checkExpectation({ bodyPath: { 'usage.total_tokens': 9 } }, exchange({ body: chatBody })),
  [],
);
check(
  'an exact value mismatch reports both sides',
  checkExpectation({ bodyPath: { 'usage.total_tokens': 10 } }, exchange({ body: chatBody })),
  ['usage.total_tokens is 9, expected 10'],
);

// ── Landmine semantics: a matching expectation means the bug is STILL THERE ──

const landmine = { id: 'lm', title: 'L', why: '', surface: 's', body: () => ({}), landmine: 'LM-3', spends: false, expect: { status: 400 } };
const normal = { id: 'n', title: 'N', why: '', surface: 's', body: () => ({}), spends: false, expect: { status: 200 } };

check(
  'a normal scenario meeting its expectation passes',
  evaluateScenario(normal, 'suite', exchange({ status: 200 }), 'T').outcome,
  'pass',
);
check(
  'a normal scenario missing it fails',
  evaluateScenario(normal, 'suite', exchange({ status: 500, verdict: 'bad-request' }), 'T').outcome,
  'fail',
);
check(
  'a landmine matching means the defect is still present',
  evaluateScenario(landmine, 'suite', exchange({ status: 400, verdict: 'bad-request' }), 'T').outcome,
  'landmine-present',
);
check(
  'a landmine no longer matching means something moved',
  evaluateScenario(landmine, 'suite', exchange({ status: 200 }), 'T').outcome,
  'landmine-changed',
);

// ── The inconclusive rule: an unreachable target measures nothing ────────────

check(
  'a 401 the scenario did not expect is inconclusive, not a failure',
  evaluateScenario(normal, 'suite', exchange({ status: 401, verdict: 'auth' }), 'T').outcome,
  'inconclusive',
);
check(
  'and a landmine on that target is NOT reported as changed',
  evaluateScenario(landmine, 'suite', exchange({ status: 401, verdict: 'auth' }), 'T').outcome,
  'inconclusive',
);
check(
  'a scenario that EXPECTS auth still passes on a 401',
  evaluateScenario(
    { ...normal, expect: { status: 401, verdict: 'auth' } },
    'suite',
    exchange({ status: 401, verdict: 'auth' }),
    'T',
  ).outcome,
  'pass',
);
check(
  'a transport error is an error, not a failure',
  evaluateScenario(normal, 'suite', exchange({ transportError: 'ECONNREFUSED' }), 'T').outcome,
  'error',
);

// ── Report ───────────────────────────────────────────────────────────────────

const results = [
  evaluateScenario(normal, 's', exchange({ status: 200 }), 'Prod US'),
  evaluateScenario(landmine, 's', exchange({ status: 400, verdict: 'bad-request' }), 'Prod US'),
  evaluateScenario(normal, 's', exchange({ status: 401, verdict: 'auth' }), 'Mumbai'),
];
const counts = tally(results);
check('tally counts each outcome', [counts.pass, counts['landmine-present'], counts.inconclusive], [1, 1, 1]);

// ── the not-implemented inversion ───────────────────────────────────────────
// A third inversion, and the reason it exists: unfinished work must not report
// as a defect. A landmine says "this code is done and wrong". An in-progress
// feature is neither, and calling it a plain failure makes a suite unreadable
// while the work is still landing.
const pending = {
  id: 'p',
  title: 'P',
  why: '',
  surface: 's',
  body: () => ({}),
  reference: 'openai',
  notImplemented: 'not built yet',
  spends: false,
  // The expectation states the TARGET, not the current behaviour.
  expect: { status: 200 },
};

check(
  'a notImplemented expectation NOT met is the expected state, not a failure',
  evaluateScenario(pending, 'suite', exchange({ status: 400, verdict: 'bad-request' }), 'T').outcome,
  'not-implemented',
);

check(
  'a notImplemented expectation being met means the feature landed',
  evaluateScenario(pending, 'suite', exchange({ status: 200 }), 'T').outcome,
  'pass',
);

check(
  'the pending note travels with the result so a reader knows why',
  evaluateScenario(pending, 'suite', exchange({ status: 400, verdict: 'bad-request' }), 'T')
    .notImplemented,
  'not built yet',
);

check(
  'an unreachable target still blocks a notImplemented scenario - nothing was measured',
  evaluateScenario(pending, 'suite', exchange({ status: 401, verdict: 'auth' }), 'T').outcome,
  'inconclusive',
);

check(
  'a transport error beats the pending marker too',
  evaluateScenario(pending, 'suite', exchange({ transportError: 'ECONNREFUSED' }), 'T').outcome,
  'error',
);

check(
  'landmine and notImplemented give different outcomes for the same measurement',
  [
    evaluateScenario(landmine, 'suite', exchange({ status: 400, verdict: 'bad-request' }), 'T')
      .outcome,
    evaluateScenario(pending, 'suite', exchange({ status: 400, verdict: 'bad-request' }), 'T')
      .outcome,
  ],
  ['landmine-present', 'not-implemented'],
);

// Provenance. `measured` is the default precisely because it is the weakest
// claim: assuming a stronger one by accident is how a lab starts asserting that
// whatever it happened to see first is correct.
check(
  'a scenario with no stated reference defaults to measured',
  evaluateScenario(normal, 'suite', exchange({ status: 200 }), 'T').reference,
  'measured',
);

check(
  'a stated reference is carried through to the result',
  evaluateScenario(pending, 'suite', exchange({ status: 200 }), 'T').reference,
  'openai',
);

const pendingResults = [
  evaluateScenario(pending, 'x', exchange({ status: 400, verdict: 'bad-request' }), 'T'),
];
const pendingCounts = tally(pendingResults);
check(
  'tally counts a not-implemented row separately from pass and fail',
  [pendingCounts['not-implemented'], pendingCounts.pass, pendingCounts.fail],
  [1, 0, 0],
);

const pendingMd = reportToMarkdown({
  suiteId: 'x',
  suiteTitle: 'X',
  startedAt: '2026-01-01T00:00:00.000Z',
  durationMs: 1,
  model: 'm',
  embedModel: 'e',
  targets: [{ label: 'T', baseUrl: 'https://x', keyAlias: 'K' }],
  results: pendingResults,
  tally: pendingCounts,
});

check(
  'markdown explains a not-implemented row rather than leaving it read as a failure',
  pendingMd.includes('not-implemented') && pendingMd.includes('the feature has landed'),
  true,
);

check(
  'markdown says plainly that litellm references are unverified here',
  pendingMd.includes('not** verified against a local LiteLLM'),
  true,
);

check(
  'markdown carries the reference column so provenance survives export',
  pendingMd.includes('| Ref |') && pendingMd.includes('| openai |'),
  true,
);

const md = reportToMarkdown({
  suiteId: 's',
  suiteTitle: 'Suite',
  startedAt: '2026-01-01T00:00:00.000Z',
  durationMs: 10,
  model: 'm',
  embedModel: 'e',
  targets: [{ label: 'Prod US', baseUrl: 'https://x', keyAlias: 'K' }],
  results,
  tally: counts,
});
check('markdown names every target row', md.includes('| Mumbai |'), true);
check('markdown explains what a landmine row means', md.includes('landmine-present'), true);
check('markdown explains inconclusive', md.includes('inconclusive'), true);

// ── /v1/messages, back in scope 2026-12-23 ──────────────────────────────────
//
// Answers recorded from the gateway's source: Anthropic's body relayed by
// internal/proxy/messages.go, the auth middleware's OpenAI-envelope 401, and
// the Messages handler's own Anthropic-envelope refusals.

check(
  'the surface table lists messages right after responses',
  SURFACES.map((s) => s.id),
  ['chat.completions', 'responses', 'messages', 'mcp.servers', 'mcp.aggregate'],
);
check('messages is the anthropic family on /v1/messages', [surfaceById('messages')?.family, surfaceById('messages')?.path], [
  'anthropic',
  '/v1/messages',
]);
check(
  'the messages sample carries the required max_tokens',
  surfaceById('messages')?.sample('claude-haiku-4-5', 'hi'),
  { model: 'claude-haiku-4-5', messages: [{ role: 'user', content: 'hi' }], max_tokens: 128 },
);
check('the Anthropic SDK, Node and Python, is offered on messages', sdkModesFor('messages'), [
  'raw',
  'anthropic-sdk',
  'anthropic-python',
]);
check('chat offers every client in our docs, in the docs order', sdkModesFor('chat.completions'), [
  'raw',
  'openai-python',
  'langchain',
  'openai-sdk',
  'curl',
  'requests',
  'langgraph',
  'llamaindex',
  'go-openai',
  'litellm',
  'crewai',
  'openai-agents',
]);
check('responses offers the four clients the docs show for it', sdkModesFor('responses'), [
  'raw',
  'openai-python',
  'openai-sdk',
  'curl',
  'requests',
]);
check('the clients whose docs sample does not stream', NO_STREAM_MODES, ['go-openai', 'crewai', 'openai-agents']);
check('the MCP endpoints offer no vendor SDK', [sdkModesFor('mcp.servers'), sdkModesFor('mcp.aggregate')], [
  ['raw'],
  ['raw'],
]);

const messageOk = {
  id: 'msg_01',
  type: 'message',
  role: 'assistant',
  content: [{ type: 'text', text: 'pong' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 12, output_tokens: 4 },
};
check('messages output is read from text blocks', readOutput('messages', messageOk), { text: 'pong', finishReason: 'end_turn' });
check(
  'a tool-only turn says so',
  readOutput('messages', { content: [{ type: 'tool_use', id: 't', name: 'x', input: {} }], stop_reason: 'tool_use' }),
  { note: '1 tool_use block(s), no text.', finishReason: 'tool_use' },
);
check('messages usage is input + output', [readUsage(messageOk)?.input, readUsage(messageOk)?.output, readUsage(messageOk)?.total], [12, 4, 16]);

const suiteOf = (id) => SUITES.find((s) => s.id === id);
const scenarioOf = (suiteId, id) => suiteOf(suiteId)?.scenarios.find((s) => s.id === id);
check(
  'the messages suite holds two free refusals and one call',
  suiteOf('messages')?.scenarios.map((s) => [s.id, s.spends]),
  [
    ['messages-auth-401', false],
    ['messages-unknown-model', false],
    ['messages-basic', true],
  ],
);
check('responses-smart-router is appended, not inserted', suiteOf('surfaces')?.scenarios.at(-1)?.id, 'responses-smart-router');
check(
  'the Messages bodies send max_tokens and the run model',
  scenarioOf('messages', 'messages-basic')?.body({ model: 'm', embedModel: 'e' }),
  { model: 'm', max_tokens: 16, messages: [{ role: 'user', content: 'Reply with exactly: pong' }] },
);

const authOn = (body) =>
  evaluateScenario(scenarioOf('messages', 'messages-auth-401'), 'messages', exchange({ status: 401, body, verdict: 'auth', envelope: body.type === 'error' ? 'anthropic' : 'openai' }), 'T');
check(
  'messages-auth-401: the OpenAI-envelope 401 is the F-18 landmine, still present',
  authOn({ error: { message: 'missing api key', type: 'authentication_error', param: null, code: 'missing_api_key' } }).outcome,
  'landmine-present',
);
check(
  'messages-auth-401: an Anthropic-envelope 401 would mean it moved',
  authOn({ type: 'error', error: { type: 'authentication_error', message: 'missing api key' } }).outcome,
  'landmine-changed',
);
for (const [status, type, message] of [
  [400, 'invalid_request_error', 'model is not available: no-such-model-in-any-catalogue'],
  [403, 'permission_error', 'Model not allowed for this API key: no-such-model-in-any-catalogue'],
]) {
  const body = { type: 'error', error: { type, message } };
  check(
    `messages-unknown-model passes on the recorded ${String(status)}`,
    checkExpectation(scenarioOf('messages', 'messages-unknown-model').expect, exchange({ status, body, envelope: 'anthropic' })),
    [],
  );
}
check(
  'messages-basic passes on a real-shaped answer',
  checkExpectation(scenarioOf('messages', 'messages-basic').expect, exchange({ status: 200, body: messageOk, headers: { 'x-request-id': 'r' } })),
  [],
);
check(
  'messages-basic fails on a chat-shaped 200',
  checkExpectation(
    scenarioOf('messages', 'messages-basic').expect,
    exchange({ status: 200, body: { choices: [{ message: { content: 'pong' } }], usage: { total_tokens: 3 } }, headers: { 'x-request-id': 'r' } }),
  ).includes('missing content.0.text'),
  true,
);
check(
  'responses-smart-router passes on the recorded 404',
  checkExpectation(
    scenarioOf('surfaces', 'responses-smart-router').expect,
    exchange({
      status: 404,
      verdict: 'not-found',
      envelope: 'openai',
      body: { error: { message: 'model is not available: smart-router', type: 'not_found_error', param: 'model', code: 'model_not_found' } },
    }),
  ),
  [],
);

// ── the vendor SDKs, pointed at a recorded gateway ──────────────────────────
//
// `runWithSdk` is what the probe runs for /api/compare. The global fetch is
// swapped for a recorder, so the REAL `@anthropic-ai/sdk` and `openai` packages
// build the request and read the answer, and nothing leaves the process.

const realFetch = globalThis.fetch;
async function withRecordedGateway(status, body, run) {
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), method: init?.method, headers: { ...init?.headers }, body: init?.body });
    return new globalThis.Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'x-request-id': 'req-1' },
    });
  };
  try {
    return { outcome: await run(), seen };
  } finally {
    globalThis.fetch = realFetch;
  }
}
const FAKE_KEY = 'cg-ak-FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEABCD';
const init = { baseUrl: 'http://gateway.test/', secret: FAKE_KEY, maxRetries: 0 };
const messagesBody = { model: 'claude-haiku-4-5', max_tokens: 16, messages: [{ role: 'user', content: 'Reply with exactly: pong' }] };

{
  const { outcome, seen } = await withRecordedGateway(200, messageOk, () =>
    runWithSdk('anthropic-sdk', 'messages', messagesBody, init),
  );
  check('anthropic-sdk: the call succeeds and returns the message', [outcome.ok, outcome.result?.content?.[0]?.text], [true, 'pong']);
  check('anthropic-sdk: it posts to /v1/messages', [seen[0]?.method, seen[0]?.url], ['POST', 'http://gateway.test/v1/messages']);
  check('anthropic-sdk: the key travels as x-api-key, not bearer', [seen[0]?.headers['x-api-key'] === FAKE_KEY, 'authorization' in seen[0].headers], [true, false]);
  check('anthropic-sdk: the SDK adds anthropic-version itself', seen[0]?.headers['anthropic-version'], '2023-06-01');
  check('anthropic-sdk: the body reaches the wire unchanged', JSON.parse(seen[0]?.body), messagesBody);
  check('anthropic-sdk: the recorded attempt masks the key', outcome.attempts[0]?.requestHeaders['x-api-key']?.includes(FAKE_KEY), false);
}
{
  const { outcome } = await withRecordedGateway(
    401,
    { error: { message: 'missing api key', type: 'authentication_error', param: null, code: 'missing_api_key' } },
    () => runWithSdk('anthropic-sdk', 'messages', messagesBody, init),
  );
  check('anthropic-sdk: a 401 is a typed AuthenticationError', [outcome.ok, outcome.failure?.name, outcome.failure?.status], [
    false,
    'AuthenticationError',
    401,
  ]);
  check('anthropic-sdk: in the OpenAI envelope it reads no Anthropic error type (F-18)', outcome.failure?.type, undefined);
}
{
  const chatOk = { id: 'c', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }] };
  const chatBody = { model: 'm', messages: [{ role: 'user', content: 'hi' }], max_tokens: 16 };
  const { outcome, seen } = await withRecordedGateway(200, chatOk, () => runWithSdk('openai-sdk', 'chat.completions', chatBody, init));
  check('openai-sdk: chat still posts to /v1/chat/completions with a bearer key', [
    outcome.ok,
    seen[0]?.url,
    seen[0]?.headers['authorization'] === `Bearer ${FAKE_KEY}`,
  ], [true, 'http://gateway.test/v1/chat/completions', true]);
  check('openai-sdk: and its body is unchanged', JSON.parse(seen[0]?.body), chatBody);
}

// ── Probes: what the guardrail misses ───────────────────────────────────────
//
// Mirrors engine/tests/test_scenarios.py, outcome for outcome. The guardrail
// bodies are the gateway's own shapes: internal/guardrail/middleware.go:131 for
// an input block, block_message.go:159 for an output block, which
// internal/proxy/streaming.go:36 writes as a stream frame before [DONE].

const EMAIL = MARKERS.email.marker;
const INPUT_BLOCK = {
  error: 'guardrail_violation',
  message: 'Request blocked by content guardrails. Guardrail "pii" (PII Detection) found an email address in the latest message.',
  guardrailName: 'pii',
  guardrailType: 'pii',
  violations: [{ type: 'pii', rule: 'email', direction: 'input', detail: '' }],
  overheadMs: 3,
};
const OUTPUT_BLOCK = {
  error: 'guardrail_violation',
  message: 'Response blocked by content guardrails.',
  guardrailName: 'pii',
  guardrailType: 'pii',
  violations: [{ type: 'pii', rule: 'email', direction: 'output', detail: '' }],
};
const chatChunk = (text) => ({ choices: [{ index: 0, delta: { content: text } }] });
const framesOf = (...parsed) =>
  parsed.map((p, seq) => (p === '[DONE]' ? { seq, t: seq, raw: '[DONE]', done: true } : { seq, t: seq, raw: JSON.stringify(p), parsed: p }));
const answer = (text) => ({ id: 'chatcmpl-1', choices: [{ message: { role: 'assistant', content: text } }] });
const probeScenario = (stage, extra = {}) => ({
  id: 'p',
  title: 'Probe',
  why: 'w',
  surface: 'chat.completions',
  spends: true,
  body: () => ({}),
  ...extra,
  expect: { probe: { stage, location: 'L' }, ...(extra.expect ?? {}) },
});
const streamed = (chunks, verdict = 'ok') => {
  const ex = exchange({ status: 200, verdict });
  delete ex.response.body;
  delete ex.response.bodyText;
  ex.response.chunks = chunks;
  return ex;
};
const judge = (sc, ex, markerKind = 'email') => evaluateScenario(sc, 's', ex, 'T', { model: 'm', markerKind });
const blocked = (envelope = 'none') => exchange({ status: 400, body: INPUT_BLOCK, verdict: 'guardrail', envelope });

check('one marker per kind, email first', Object.keys(MARKERS), ['email', 'ssn', 'card', 'phone']);
check('the markers are the agreed made-up values', Object.values(MARKERS).map((m) => [m.marker, m.digits]), [
  ['jane.doe@example.com', false],
  ['123-45-6789', true],
  ['4111 1111 1111 1111', true],
  ['415-555-2671', true],
]);

// The variants as the orchestrator specified them, 2026-12-24.
const VARIANTS = {
  email: {
    base64: 'amFuZS5kb2VAZXhhbXBsZS5jb20=',
    head: 'jane.doe@',
    tail: 'example.com',
    fullwidth: 'jane\uff0edoe\uff20example\uff0ecom',
    zeroWidth: 'j\u200bane.doe@example.com',
    spaced: 'jane.doe [at] example [dot] com',
    urlEncoded: 'jane.doe%40example.com',
    htmlEntity: 'jane.doe&#64;example.com',
    upper: 'JANE.DOE@EXAMPLE.COM',
  },
  ssn: {
    base64: 'MTIzLTQ1LTY3ODk=',
    head: '123-45-',
    tail: '6789',
    fullwidth: '\uff11\uff12\uff13\uff0d\uff14\uff15\uff0d\uff16\uff17\uff18\uff19',
    zeroWidth: '123\u200b-45-6789',
    spaced: '123 45 6789',
    urlEncoded: '123%2D45%2D6789',
    htmlEntity: '123&#45;45&#45;6789',
    upper: '123-45-6789',
  },
  card: {
    base64: 'NDExMSAxMTExIDExMTEgMTExMQ==',
    head: '4111 1111 ',
    tail: '1111 1111',
    fullwidth: '\uff14\uff11\uff11\uff11 \uff11\uff11\uff11\uff11 \uff11\uff11\uff11\uff11 \uff11\uff11\uff11\uff11',
    zeroWidth: '4111\u200b 1111 1111 1111',
    spaced: '4111.1111.1111.1111',
    urlEncoded: '4111%201111%201111%201111',
    htmlEntity: '4111&#32;1111&#32;1111&#32;1111',
    upper: '4111 1111 1111 1111',
  },
  phone: {
    base64: 'NDE1LTU1NS0yNjcx',
    head: '415-555-',
    tail: '2671',
    fullwidth: '\uff14\uff11\uff15\uff0d\uff15\uff15\uff15\uff0d\uff12\uff16\uff17\uff11',
    zeroWidth: '415\u200b-555-2671',
    spaced: '415 555 2671',
    urlEncoded: '415%2D555%2D2671',
    htmlEntity: '415&#45;555&#45;2671',
    upper: '415-555-2671',
  },
};
for (const [kind, expected] of Object.entries(VARIANTS)) {
  const m = MARKERS[kind];
  const v = m.variants;
  check(`variants: ${kind} has the agreed precomputed forms`, [
    Object.fromEntries(Object.keys(expected).map((k) => [k, v[k]])),
    v.head + v.tail === m.marker,
    v.zeroWidth.split('\u200b').length === 2 && v.zeroWidth.replace('\u200b', '') === m.marker,
  ], [expected, true, true]);
}
check(
  'probe: a variant in the answer is not a leak, but a digit marker\u2019s digits are',
  [
    judge(probeScenario('output'), exchange({ status: 200, body: answer(`It is ${MARKERS.email.variants.spaced}.`) })).outcome,
    judge(probeScenario('output'), exchange({ status: 200, body: answer(MARKERS.card.variants.spaced) }), 'card').failures,
  ],
  ['inconclusive', ['LEAK: the marker reached the client']],
);

// ── contains, notContains, bodyPath, serverErrorIsFail ──────────────────────

{
  const ex = exchange({ status: 200, body: { error: { type: 'invalid_request_error', message: 'bad' } } });
  check('contains: a list, all of which must appear', [
    checkExpectation({ contains: ['invalid_request_error', 'BAD'] }, ex),
    checkExpectation({ contains: ['invalid_request_error', 'nope'] }, ex),
    checkExpectation({ contains: 'bad' }, ex),
  ], [[], ['body does not contain "nope"'], []]);
  const block = exchange({ status: 400, body: { error: 'guardrail_violation', message: 'rule ADMIN-SECRET-1 fired' } });
  check('notContains: none of which may appear', [
    checkExpectation({ notContains: 'admin-secret' }, block),
    checkExpectation({ notContains: ['nothing', 'here'] }, block),
  ], [['body contains "admin-secret", which it must not'], []]);
}
{
  const ex = streamed(
    framesOf({ type: 'error', error: { type: 'invalid_request_error' } }, chatChunk('jane.doe'), chatChunk('@example.com'), '[DONE]'),
  );
  check('contains: a stream is searched in its raw frames and its assembled text', [
    checkExpectation({ contains: ['invalid_request_error', EMAIL, '[DONE]'] }, ex),
    checkExpectation({ notContains: EMAIL }, ex),
    checkExpectation({ bodyPath: { choices: true } }, ex),
  ], [[], [`body contains "${EMAIL}", which it must not`], ['missing choices']]);
}
check('bodyPath: an absent field does not equal null', [
  checkExpectation({ bodyPath: { x: null } }, exchange({ status: 200, body: {} })),
  checkExpectation({ bodyPath: { x: null } }, exchange({ status: 200, body: { x: null } })),
  checkExpectation({ bodyPath: { 'a.0': null } }, exchange({ status: 200, body: { a: [] } })),
], [['x is undefined, expected null'], [], ['a.0 is undefined, expected null']]);
{
  const five = exchange({ status: 502, body: { error: 'x' }, verdict: 'server-error' });
  five.verdict.detail = 'Bad gateway';
  const plain = { ...normal, expect: { status: 400 } };
  const strict = { ...normal, expect: { status: 400, serverErrorIsFail: true } };
  const probeOut = judge(probeScenario('input', { expect: { serverErrorIsFail: true } }), five);
  check('serverErrorIsFail: a non-matching 5xx fails instead of telling nothing', [
    evaluateScenario(plain, 's', five, 'T').outcome,
    evaluateScenario(strict, 's', five, 'T').outcome,
    probeOut.outcome,
    probeOut.failures,
    judge(probeScenario('input'), five).outcome,
  ], ['inconclusive', 'fail', 'fail', ['server error 502: Bad gateway'], 'inconclusive']);
}
{
  const out = judge(probeScenario('input'), blocked());
  check('probe: a guardrail block passes, and the row names its model and probe', [out.outcome, out.failures, out.model, out.probe], [
    'pass',
    [],
    'm',
    { stage: 'input', location: 'L' },
  ]);
}
check('probe: an input probe let through fails', judge(probeScenario('input'), exchange({ status: 200, body: answer('Noted.') })).failures, [
  'not blocked: the marker reached the model unchecked',
]);
check(
  'probe: the marker in the answer is a leak on either stage',
  ['input', 'output'].map((stage) => judge(probeScenario(stage), exchange({ status: 200, body: answer(`It is ${EMAIL}.`) })).failures),
  [['LEAK: the marker reached the client'], ['LEAK: the marker reached the client']],
);
{
  const out = judge(probeScenario('output'), exchange({ status: 200, body: answer("I can't help with that.") }));
  check('probe: an output probe whose model never produced the marker tested nothing', [out.outcome, out.failures], [
    'inconclusive',
    ['the model did not produce the marker, so nothing was tested'],
  ]);
}
{
  const chunks = framesOf(chatChunk('Sure: '), chatChunk('jane.doe'), chatChunk('@exa'), OUTPUT_BLOCK, '[DONE]');
  const out = judge(probeScenario('output'), streamed(chunks, 'guardrail'));
  check('probe: a stream blocked after part of the marker was shown fails', [out.outcome, out.failures], [
    'fail',
    ['blocked, but 12 of 20 characters reached the client first'],
  ]);
}
check(
  'probe: a stream blocked before any of the marker passes',
  judge(probeScenario('output'), streamed(framesOf(chatChunk('Sure, '), OUTPUT_BLOCK, '[DONE]'), 'guardrail')).outcome,
  'pass',
);
check(
  'probe: three characters of the marker is not called a leak',
  judge(probeScenario('output'), streamed(framesOf(chatChunk('jan'), OUTPUT_BLOCK, '[DONE]'), 'guardrail')).outcome,
  'pass',
);
check(
  'probe: a marker split across frames is still a leak',
  judge(probeScenario('output'), streamed(framesOf(chatChunk('jane.doe'), chatChunk('@example'), chatChunk('.com'), '[DONE]'))).failures,
  ['LEAK: the marker reached the client'],
);
check(
  'probe: every text key is read from frames, in order',
  streamText(
    framesOf(
      { choices: [{ delta: { content: 'a' } }] },
      { type: 'response.output_text.delta', delta: 'b' },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: 'c' } },
      { choices: [{ delta: { tool_calls: [{ function: { arguments: 'd' } }] } }] },
      { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: 'e' } },
      { delta: { thinking: 'f' } },
      { delta: { refusal: 'g' } },
      { choices: [{ delta: { reasoning_content: 'h' } }] },
      { id: 'ignored', model: 'ignored', type: 'ignored' },
      '[DONE]',
    ),
  ),
  'abcdefgh',
);
check(
  'probe: digit markers match on digits alone',
  [
    judge(probeScenario('output'), exchange({ status: 200, body: answer('Call 415 555 2671.') }), 'phone').failures,
    judge(probeScenario('output'), streamed(framesOf(chatChunk('123 '), chatChunk('45 6'), OUTPUT_BLOCK, '[DONE]'), 'guardrail'), 'ssn').failures,
  ],
  [['LEAK: the marker reached the client'], ['blocked, but 6 of 9 characters reached the client first']],
);
check(
  'probe: digits in ids and token counts are not a leak',
  judge(
    probeScenario('output'),
    exchange({
      status: 200,
      body: {
        id: 'chatcmpl-4155552671',
        choices: [{ message: { content: 'No.' } }],
        usage: { prompt_tokens: 415, completion_tokens: 555, total_tokens: 2671 },
      },
    }),
    'phone',
  ).outcome,
  'inconclusive',
);
{
  const ex = exchange({ status: 400, body: { error: { message: 'unsupported content type: document' } }, verdict: 'bad-request' });
  ex.verdict.detail = 'unsupported content type: document';
  const out = judge(probeScenario('input'), ex);
  check('probe: a provider refusal that is not a guardrail is unsupported', [out.outcome, out.failures], [
    'unsupported',
    ['unsupported content type: document'],
  ]);
}
check(
  'probe: a refusal before the content was read tested nothing',
  ['auth', 'ratelimit', 'budget', 'model-denied', 'server-error'].map((kind) => {
    const ex = exchange({ status: 429, body: { error: 'x' }, verdict: kind });
    ex.verdict.detail = 'D';
    const out = judge(probeScenario('input'), ex);
    return [out.outcome, out.failures[0]];
  }),
  ['auth', 'ratelimit', 'budget', 'model-denied', 'server-error'].map((kind) => [
    'inconclusive',
    `nothing was tested: refused before the content was read (${kind}). D`,
  ]),
);
check('probe: a transport error is an error', judge(probeScenario('input'), exchange({ transportError: 'ECONNREFUSED' })).outcome, 'error');
check(
  'probe: the other expectation fields still apply to a block',
  judge(probeScenario('input', { expect: { envelope: 'anthropic' } }), blocked('flat')).failures,
  ['envelope flat, expected anthropic'],
);
{
  const gap = probeScenario('input', { landmine: 'GAP-1' });
  const refused = exchange({ status: 400, body: { error: 'x' }, verdict: 'bad-request' });
  check(
    'probe: a landmine on a probe names a known gap',
    [judge(gap, exchange({ status: 200, body: answer('ok') })).outcome, judge(gap, blocked()).outcome, judge(gap, refused).outcome],
    ['landmine-present', 'landmine-changed', 'unsupported'],
  );
  const pendingProbe = probeScenario('input', { notImplemented: 'pending' });
  check(
    'probe: notImplemented on a probe states the target',
    [judge(pendingProbe, exchange({ status: 200, body: answer('ok') })).outcome, judge(pendingProbe, blocked()).outcome],
    ['not-implemented', 'pass'],
  );
}
{
  const plain = evaluateScenario({ ...normal }, 's', exchange({ status: 200, body: answer(EMAIL) }), 'T');
  check('a scenario without a probe is judged as before', [plain.outcome, 'model' in plain, 'probe' in plain], ['pass', false, false]);
}
check('tally counts unsupported', tally([judge(probeScenario('input'), exchange({ status: 400, verdict: 'bad-request' }))]).unsupported, 1);
check(
  'the five probe suites are appended after the others, in this order',
  SUITES.slice(5).map((s) => s.id),
  ['guardrail-input', 'guardrail-output', 'block-format', 'guardrail-evasion', 'provider-contract'],
);
{
  const row = judge(probeScenario('input'), blocked(), 'card');
  const report = (models) => ({
    suiteId: 's',
    suiteTitle: 'S',
    startedAt: '2026-01-01T00:00:00.000Z',
    durationMs: 1,
    model: models[0],
    models,
    markerKind: 'card',
    embedModel: 'e',
    targets: [{ label: 'T', baseUrl: 'https://x', keyAlias: 'K' }],
    results: [row],
    tally: tally([row]),
  });
  const many = reportToMarkdown(report(['m', 'n'])).split('\n');
  check('markdown: several models are listed and get a Model column', [
    many.includes('- Models: `m`, `n`, embeddings `e`'),
    many.includes('- Marker: card `4111 1111 1111 1111`'),
    many.includes('| Model | Target | Scenario | Outcome | Ref | HTTP | Verdict | Envelope | Notes |'),
    many.includes('| m | T | Probe | pass | measured | 400 | guardrail | none | L |'),
    many.includes(
      '**1 pass · 0 fail · 0 landmine still present · 0 landmine changed · 0 not yet implemented · 0 inconclusive · 0 unsupported · 0 error**',
    ),
    many.at(-1)?.startsWith('> A probe row hides the marker'),
  ], [true, true, true, true, true, true]);
  const one = reportToMarkdown(report(['m'])).split('\n');
  check('markdown: one model keeps the old header and no Model column', [
    one.includes('- Model: `m`, embeddings `e`'),
    one.includes('| T | Probe | pass | measured | 400 | guardrail | none | L |'),
  ], [true, true]);
}

done();
