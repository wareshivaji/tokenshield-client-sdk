import { createSuite } from './_harness.mjs';

import { analyseStream, checkMcpItems, checkResponsesLifecycle } from '../dist/index.js';

const { check, truthy, done } = createSuite('responses lifecycle + tool listing');

// Checks mined from LiteLLM v1.100.0's own regression tests, Phase 4:
//   test_streaming_mcp_event_order_and_response_id_consistency
//   test_no_duplicate_mcp_tools_in_streaming_e2e

let seq = 0;
const ev = (type, extra = {}) => ({
  seq: (seq += 1),
  t: seq,
  raw: '',
  parsed: { type, ...extra },
});
const withId = (type, id) => ev(type, { response: { id } });

// ── a well-formed stream ────────────────────────────────────────────────────

const good = checkResponsesLifecycle([
  withId('response.created', 'resp_A'),
  withId('response.in_progress', 'resp_A'),
  ev('response.output_item.added'),
  ev('response.mcp_list_tools.in_progress'),
  ev('response.mcp_list_tools.completed'),
  ev('response.output_text.delta', { delta: 'hi' }),
  withId('response.completed', 'resp_A'),
]);
check('a conformant stream passes', good.ok, true);
check('nothing missing', good.missing, []);
check('no problems', good.problems, []);
check('one response id', good.responseIds, ['resp_A']);
check('one created, one completed', [good.createdCount, good.completedCount], [1, 1]);

// ── response.in_progress: the event we were not checking at all ─────────────

const noInProgress = checkResponsesLifecycle([
  withId('response.created', 'resp_A'),
  ev('response.output_item.added'),
  withId('response.completed', 'resp_A'),
]);
check('a missing response.in_progress is reported', noInProgress.missing, ['response.in_progress']);
check('and that alone fails the stream', noInProgress.ok, false);

check(
  'a missing terminal event is reported too',
  checkResponsesLifecycle([
    withId('response.created', 'resp_A'),
    withId('response.in_progress', 'resp_A'),
    ev('response.output_item.added'),
  ]).missing,
  ['response.completed'],
);

// ── ordering ────────────────────────────────────────────────────────────────

const wrongOrder = checkResponsesLifecycle([
  withId('response.in_progress', 'resp_A'),
  withId('response.created', 'resp_A'),
  ev('response.output_item.added'),
  withId('response.completed', 'resp_A'),
]);
truthy(
  'created arriving after in_progress is reported',
  wrongOrder.problems.some((p) => p.includes('response.created arrived after response.in_progress')),
);

// MCP events belong INSIDE an output item, so the item must open first.
const mcpTooEarly = checkResponsesLifecycle([
  withId('response.created', 'resp_A'),
  withId('response.in_progress', 'resp_A'),
  ev('response.mcp_list_tools.in_progress'),
  ev('response.output_item.added'),
  withId('response.completed', 'resp_A'),
]);
truthy(
  'an MCP listing event before output_item.added is reported',
  mcpTooEarly.problems.some((p) => p.includes('belong inside an output item')),
);

// A missing event must NOT also produce a bogus ordering complaint about
// itself — that would report one defect twice and bury the real one.
check(
  'a missing event is reported once, not as an ordering violation too',
  noInProgress.problems,
  [],
);

// ── the response id, where we are deliberately STRICTER than LiteLLM ────────
// Their test groups events into "cycles" and only requires consistency within
// a cycle, because a two-round LiteLLM conversation emits two created/completed
// pairs with different ids in one stream. That is not the shape a Responses
// stream is defined to have. We assert exactly one of each.

const twoCycles = checkResponsesLifecycle([
  withId('response.created', 'resp_A'),
  withId('response.in_progress', 'resp_A'),
  ev('response.output_item.added'),
  withId('response.completed', 'resp_A'),
  withId('response.created', 'resp_B'),
  withId('response.in_progress', 'resp_B'),
  withId('response.completed', 'resp_B'),
]);
check('two lifecycle cycles are counted', [twoCycles.createdCount, twoCycles.completedCount], [2, 2]);
check('both ids are collected', twoCycles.responseIds, ['resp_A', 'resp_B']);
check('and it FAILS, unlike the LiteLLM test it came from', twoCycles.ok, false);
truthy(
  'the duplicate created is named',
  twoCycles.problems.some((p) => p.includes('2 response.created events')),
);
truthy(
  'and the id divergence is named with the ids',
  twoCycles.problems.some((p) => p.includes('resp_A') && p.includes('resp_B')),
);

// ── robustness: a real stream carries frames this reader must ignore ────────

check(
  'comments, non-JSON frames and untyped payloads are skipped, not crashed on',
  checkResponsesLifecycle([
    { seq: 1, t: 1, raw: ': keep-alive', comment: true },
    { seq: 2, t: 2, raw: 'garbage' },
    { seq: 3, t: 3, raw: '{}', parsed: {} },
    { seq: 4, t: 4, raw: '[]', parsed: [] },
    withId('response.created', 'resp_A'),
    withId('response.in_progress', 'resp_A'),
    ev('response.output_item.added'),
    withId('response.completed', 'resp_A'),
  ]).ok,
  true,
);
check('an empty stream reports every required event missing', checkResponsesLifecycle([]).missing.length, 4);

// A lifecycle event with no response object must not invent an id.
check(
  'a lifecycle event carrying no response object contributes no id',
  checkResponsesLifecycle([
    ev('response.created'),
    ev('response.in_progress'),
    ev('response.output_item.added'),
    ev('response.completed'),
  ]).responseIds,
  [],
);

// ── duplicate tool names, from test_no_duplicate_mcp_tools_in_streaming_e2e ─
// LiteLLM had this exact bug: the parent handler processed MCP tools once and
// the streaming iterator processed them again.

const listing = (tools) => ({
  output: [{ type: 'mcp_list_tools', id: 'x', server_label: 'S', tools }],
});

const dupes = checkMcpItems(
  listing([
    { name: 'search', description: 'd', input_schema: {} },
    { name: 'search', description: 'd', input_schema: {} },
    { name: 'fetch', description: 'd', input_schema: {} },
  ]),
);
truthy('a duplicated tool name is reported', dupes.some((i) => i.kind === 'duplicate-tool-name'));
truthy(
  'and it names the offending tool, not just a count',
  dupes.some((i) => i.kind === 'duplicate-tool-name' && i.detail.includes('search')),
);
truthy('fetch is not accused', !dupes.some((i) => i.detail.includes('fetch')));

check(
  'a clean listing reports no duplicate',
  checkMcpItems(
    listing([
      { name: 'search', description: 'd', input_schema: {} },
      { name: 'fetch', description: 'd', input_schema: {} },
    ]),
  ).filter((i) => i.kind === 'duplicate-tool-name'),
  [],
);

// ── missing description — LiteLLM asserts name, description AND parameters ──

const noDesc = checkMcpItems(listing([{ name: 'search', input_schema: {} }]));
truthy('a tool with no description is reported', noDesc.some((i) => i.kind === 'missing-description'));
truthy(
  'and the reason is given, not just the fact',
  noDesc.some((i) => i.kind === 'missing-description' && i.detail.includes('how the model decides')),
);
check(
  'an empty-string description counts as missing',
  checkMcpItems(listing([{ name: 'search', description: '', input_schema: {} }]))
    .filter((i) => i.kind === 'missing-description').length,
  1,
);
check(
  'a complete tool raises nothing at all',
  checkMcpItems(listing([{ name: 'search', description: 'Finds things', input_schema: {} }])),
  [],
);

// ── /v1/messages streams, and streams that break after they open ────────────
//
// Frames recorded from the gateway's own writers (2026-12-23): Anthropic's
// event stream relayed by internal/proxy/messages.go, `stream_error` from
// streaming.go:279, and a guardrail OutputBlockBody followed by [DONE].

let mseq = -1;
const frame = (event, parsed) => ({ seq: (mseq += 1), t: mseq * 10, event, raw: JSON.stringify(parsed), parsed });
const anthropicStream = [
  frame('message_start', {
    type: 'message_start',
    message: { id: 'msg_01', role: 'assistant', content: [], usage: { input_tokens: 12, output_tokens: 1 } },
  }),
  frame('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
  frame('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'po' } }),
  frame('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ng' } }),
  frame('content_block_stop', { type: 'content_block_stop', index: 0 }),
  frame('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } }),
  frame('message_stop', { type: 'message_stop' }),
];
const messages = analyseStream('messages', anthropicStream);
check('messages: text is assembled from text_delta frames', messages.text, 'pong');
check('messages: the stop reason is read from message_delta.delta', messages.finishReason, 'end_turn');
check(
  'messages: usage joins input (message_start) and output (message_delta)',
  [messages.usage?.input, messages.usage?.output, messages.usage?.total],
  [12, 4, 16],
);
check('messages: a clean stream has no anomalies and no [DONE] complaint', messages.anomalies, []);
check('messages: a clean stream carries no error', messages.error, undefined);

const overloaded = analyseStream('messages', [
  ...anthropicStream.slice(0, 3),
  frame('error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }),
]);
check('messages: an error event is reported as the stream error', overloaded.error?.code, 'overloaded_error');
truthy(
  'messages: and named in the anomalies',
  overloaded.anomalies.some((a) => a.issue === 'stream ended on an error (overloaded_error): Overloaded'),
);

const chatDelta = { seq: 0, t: 1, raw: '', parsed: { id: 'c', created: 1, choices: [{ index: 0, delta: { content: 'po' } }] } };
const doneFrame = { seq: 2, t: 3, raw: '[DONE]', done: true };
const midStream = analyseStream('chat.completions', [
  chatDelta,
  { seq: 1, t: 2, raw: '', parsed: { error: 'stream_error', message: 'upstream reset' } },
]);
check('chat: stream_error is read as a flat error frame', midStream.error, {
  message: 'upstream reset',
  code: 'stream_error',
  seq: 1,
});
const blocked = analyseStream('chat.completions', [
  chatDelta,
  {
    seq: 1,
    t: 2,
    raw: '',
    parsed: {
      error: 'guardrail_violation',
      message: 'Response blocked by content guardrails. Guardrail "No secrets" found content it does not allow in the model\'s answer.',
      guardrailName: 'No secrets',
      guardrailType: 'CUSTOM_CODE',
    },
  },
  doneFrame,
]);
check('chat: an output guardrail block is the stream error', blocked.error?.code, 'guardrail_violation');
truthy('chat: with the gateway\'s own sentence', blocked.error?.message.startsWith('Response blocked'));
const toolFrame = { seq: 1, t: 2, raw: '', parsed: { type: 'mcp_tool_call', tool: 't', server: 's', status: 'error', result: 'x' } };
check(
  'chat: a failed MCP tool frame is not a stream error — the turn carries on',
  analyseStream('chat.completions', [chatDelta, toolFrame, doneFrame]).error,
  undefined,
);
check(
  'responses: a guardrail block under event: error is read too',
  analyseStream('responses', [
    { seq: 0, t: 1, event: 'error', raw: '', parsed: { error: 'guardrail_violation', message: 'Response blocked' } },
  ]).error?.code,
  'guardrail_violation',
);

done();
