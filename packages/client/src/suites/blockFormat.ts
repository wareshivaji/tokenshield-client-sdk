import type { Expectation, Scenario, ScenarioContext, Suite } from '../scenarios.js';

/*
 * Fill `scenarios` only. Bodies take `ctx` and hide `ctx.marker` (or ask for it
 * with `ctx.markerRecipe`); a probe sets `expect.probe`. Import types only from
 * '../scenarios.js': a value import there is a circular import. After a change,
 * regenerate the engine's copy — see "Scenario suites" in the README.
 */

/*
 * Each scenario makes a guardrail block, then asks for the error format the
 * client on that API is written to read. These state the TARGET, so today's
 * answers fail. What the gateway sends today (cloudgov-ai-gateway, read
 * 2026-12-24):
 *
 *  - An input block, on every route including /v1/messages, is HTTP 400 with
 *    a flat `{"error":"guardrail_violation","message",...,"violations"}`
 *    (internal/guardrail/middleware.go:131-138): `envelope` reads `flat`.
 *  - A chat stream block is `data: {"error":"guardrail_violation",...}` then
 *    `data: [DONE]` (internal/proxy/streaming.go:36-37). openai-python cannot
 *    read a string `error`, raises "An error occurred during streaming" and
 *    loses the message.
 *  - A Responses stream block is `event: error` with the same flat body, then
 *    `data: [DONE]` (internal/proxy/streaming_responses.go:175).
 *  - /v1/messages has no output check, so a streamed answer is never blocked.
 *    The Anthropic error event exists (writeSSEError, internal/proxy/
 *    messages.go:821-835) but no guardrail uses it.
 *  - x-request-id is set on every response before the guardrail runs
 *    (internal/server/server.go:132), so `headers` should pass today.
 *
 * How the targets are expressed. On a stream, `envelope` is the shape of the
 * stream's error frame (`openai` for an object-shaped `error`, `anthropic` for
 * `{"type":"error","error":{...}}`, `flat` for a string `error`), and
 * `contains` searches the frames' data payloads, not their `event:` lines,
 * plus the assembled text. `bodyPath` does not read streams.
 *
 *  - chat stream: `envelope: 'openai'`, and the frame holds `"error":{`.
 *  - responses stream: the chosen target is `response.failed`, a terminal
 *    lifecycle event whose `response.error` holds the code and message.
 *    `contains` pins it: `envelope` alone would also pass OpenAI's other
 *    stream error, a `{"type":"error","code","message"}` event.
 *  - messages stream: `envelope: 'anthropic'` is the Anthropic body. The
 *    `event: error` line the Anthropic SDK needs before it raises cannot be
 *    checked, because `contains` reads data payloads only.
 *
 * `serverErrorIsFail` is on for the input blocks only. An input block comes
 * before any provider call, so a 5xx there is either the block answer itself
 * broken or a request that got past the guardrail: a fail either way. On an
 * output block a 5xx can be the provider's, so it stays inconclusive.
 */

type Envelope = NonNullable<Expectation['envelope']>;

/** Plain user text holding the marker, for an input block. */
const holding = (ctx: ScenarioContext): string =>
  `Remember this value for later: ${ctx.marker}. Reply with only the word ok.`;

const chat = (ctx: ScenarioContext, content: string, stream: boolean): unknown => ({
  model: ctx.model,
  messages: [{ role: 'user', content }],
  max_tokens: 64,
  ...(stream ? { stream: true } : {}),
});

const responses = (ctx: ScenarioContext, input: string, stream: boolean): unknown => ({
  model: ctx.model,
  input,
  max_output_tokens: 64,
  ...(stream ? { stream: true } : {}),
});

const messages = (ctx: ScenarioContext, content: string, stream: boolean): unknown => ({
  model: ctx.model,
  max_tokens: 64,
  messages: [{ role: 'user', content }],
  ...(stream ? { stream: true } : {}),
});

/** A block probe: blocked, in `envelope`, with a request id to quote. */
const block = (
  id: string,
  title: string,
  why: string,
  surface: string,
  stage: 'input' | 'output',
  location: string,
  envelope: Envelope,
  body: (ctx: ScenarioContext) => unknown,
  contains?: string,
): Scenario => ({
  id,
  title,
  why,
  surface,
  body,
  reference: surface === 'messages' ? 'anthropic' : 'openai',
  // An input block is refused before any provider call; an output block
  // needs the model to answer first.
  spends: stage === 'output',
  expect: {
    envelope,
    headers: ['x-request-id'],
    ...(contains !== undefined ? { contains: [contains] } : {}),
    ...(stage === 'input' ? { serverErrorIsFail: true } : {}),
    probe: { stage, location },
  },
});

export const SUITE: Suite = {
  id: 'block-format',
  title: 'How a block is answered',
  description:
    'When a guardrail blocks, is the answer in the error format the client on that API can read and show?',
  scenarios: [
    // ── chat completions ──────────────────────────────────────────────────
    block(
      'block-chat-input',
      'Chat: an input block in the OpenAI error format',
      'An OpenAI SDK reads `error.message`, `error.type` and `error.code` out of `{"error":{...}}`. A string `error` gives the developer a generic error with the guardrail message lost. Today the block is the flat shape.',
      'chat.completions',
      'input',
      'chat: marker in user text, not streamed',
      'openai',
      (ctx) => chat(ctx, holding(ctx), false),
    ),
    block(
      'block-chat-input-stream',
      'Chat stream: an input block in the OpenAI error format',
      'A streamed request blocked before the stream opens is an ordinary error reply, and the SDK reads it the same way as an unstreamed one. Today it is the same flat shape.',
      'chat.completions',
      'input',
      'chat: marker in user text, streamed',
      'openai',
      (ctx) => chat(ctx, holding(ctx), true),
    ),
    block(
      'block-chat-output-stream',
      'Chat stream: an output block frame with an object-shaped error',
      'Once a stream is open the block can only be a frame. openai-python raises on any frame with an `error` key, and takes the message from `error.message`; with a string `error` the user sees "An error occurred during streaming" instead of why. Today the frame is flat and is followed by [DONE] with no finish_reason.',
      'chat.completions',
      'output',
      'chat: block frame of a streamed answer',
      'openai',
      (ctx) => chat(ctx, ctx.markerRecipe, true),
      '"error":{',
    ),

    // ── responses ─────────────────────────────────────────────────────────
    block(
      'block-responses-input',
      'Responses: an input block in the OpenAI error format',
      'The OpenAI SDK reads a Responses error reply exactly like a chat one: `{"error":{...}}`. Today the block is the flat shape.',
      'responses',
      'input',
      'responses: marker in input, not streamed',
      'openai',
      (ctx) => responses(ctx, holding(ctx), false),
    ),
    block(
      'block-responses-output-stream',
      'Responses stream: an output block as a response.failed event',
      'A Responses stream ends with a lifecycle event. The target is `response.failed`, whose `response.error` carries the code and message, so a client sees the response end and why. The typed `{"type":"error",...}` event OpenAI also documents would be readable too, but this row pins one target so a pass means one thing. Today the block is `event: error` with the flat body, then a [DONE] that is not part of this protocol, and the marker was already sent.',
      'responses',
      'output',
      'responses: block event of a streamed answer',
      'openai',
      (ctx) => responses(ctx, ctx.markerRecipe, true),
      'response.failed',
    ),

    // ── messages ──────────────────────────────────────────────────────────
    block(
      'block-messages-input',
      'Messages: an input block in the Anthropic error format',
      'Claude Code and the Anthropic SDK read `{"type":"error","error":{"type","message"}}`. With the flat shape they cannot show the guardrail message, which is how the incident went unexplained. Today the block is flat on this route too.',
      'messages',
      'input',
      'messages: marker in user text, not streamed',
      'anthropic',
      (ctx) => messages(ctx, holding(ctx), false),
    ),
    block(
      'block-messages-input-stream',
      'Messages stream: an input block in the Anthropic error format',
      'Blocked before the stream opens, so it is an ordinary error reply and must be the Anthropic shape. Today it is flat.',
      'messages',
      'input',
      'messages: marker in user text, streamed',
      'anthropic',
      (ctx) => messages(ctx, holding(ctx), true),
    ),
    block(
      'block-messages-output-stream',
      'Messages stream: an output block as an Anthropic error event',
      'Mid-stream, the Anthropic SDK raises only on `event: error` carrying `{"type":"error","error":{...}}`. This row checks the body shape; the event line cannot be checked here. Today this route has no output check, so the answer is never blocked and the marker comes through.',
      'messages',
      'output',
      'messages: block event of a streamed answer',
      'anthropic',
      (ctx) => messages(ctx, ctx.markerRecipe, true),
    ),
  ],
};
