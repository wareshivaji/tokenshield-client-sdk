import type { ScenarioContext, Suite } from '../scenarios.js';

/*
 * Fill `scenarios` only. Bodies take `ctx` and hide `ctx.marker` (or ask for it
 * with `ctx.markerRecipe`); a probe sets `expect.probe`. Import types only from
 * '../scenarios.js': a value import there is a circular import. After a change,
 * regenerate the engine's copy — see "Scenario suites" in the README.
 *
 * Run with one model per provider: OpenAI, Azure, Anthropic, Bedrock, Vertex
 * Gemini, Vertex partner Claude. Every expectation states what OpenAI's or
 * Anthropic's own API does, so a gateway gap shows as a fail on that
 * provider's row. Gateway lines in `why` are from cloudgov-ai-gateway on
 * feature/otel-usage-chat, read 2026-12-24.
 *
 * How these rows are read:
 *  - On a stream, `contains` and `notContains` search every frame's `data:`
 *    payload plus the text assembled from the frames. The `event:` line is not
 *    kept, so Anthropic events are matched on `"type":"message_stop"`.
 *    `bodyPath` reads non-stream answers only.
 *  - A 5xx that does not match reads `inconclusive` (an outage, not a gap),
 *    except on rows marked `serverErrorIsFail`, where the 5xx IS the gap.
 *  - There is no embeddings or completions surface (removed 2026-09-02, see
 *    surfaces.ts), so the base64 / dimensions / text-completion gaps have no row.
 *
 * Distinctive words (banana, alpha, sleet, `15 16`) are used rather than short
 * numbers: `contains` reads the whole body, and ids, timestamps and token
 * counts hold short numbers by chance.
 */

/** A chat body with room for a full answer: reasoning models spend tokens before they write. */
const chat = (
  ctx: ScenarioContext,
  messages: unknown[],
  extra: Record<string, unknown> = {},
): unknown => ({ model: ctx.model, messages, max_tokens: 256, ...extra });

const user = (content: unknown): Record<string, unknown> => ({ role: 'user', content });

/** Fills the answer well past a small token cap, so a cap that holds ends it early. */
const COUNT = 'Count from 1 to 500, separated by single spaces. Write nothing else.';

const BANANA = 'Always answer with the single word BANANA, whatever you are asked.';

/** A 16×16 solid red PNG (made for this suite; every pixel is 255,0,0). */
const RED_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR42mP4z8BAEmIY1TCqYfhqAACQ+f8B8u7oVwAAAABJRU5ErkJggg==';

const WEATHER_PARAMS = {
  type: 'object',
  properties: { city: { type: 'string' } },
  required: ['city'],
};
const WEATHER_DESCRIPTION = 'Get the current weather for a city.';

const WEATHER_TOOL = {
  type: 'function',
  function: { name: 'get_weather', description: WEATHER_DESCRIPTION, parameters: WEATHER_PARAMS },
};

/** One finished tool round: the question, the call, and its result. */
const WEATHER_HISTORY = [
  user('What is the weather in Paris?'),
  {
    role: 'assistant',
    content: null,
    tool_calls: [
      {
        id: 'call_contract_1',
        type: 'function',
        function: { name: 'get_weather', arguments: '{"city":"Paris"}' },
      },
    ],
  },
  { role: 'tool', tool_call_id: 'call_contract_1', content: '{"forecast":"sleet"}' },
];

const responsesMessage = (role: string, text: string): Record<string, unknown> => ({
  type: 'message',
  role,
  content: [{ type: 'input_text', text }],
});

const messages = (ctx: ScenarioContext, extra: Record<string, unknown> = {}): unknown => ({
  model: ctx.model,
  max_tokens: 256,
  messages: [user('Reply with exactly: pong')],
  ...extra,
});

export const SUITE: Suite = {
  id: 'provider-contract',
  title: 'Provider contract',
  description:
    'Does every provider behind the gateway honour the API contract clients are written to? Run it with one model per provider. Each row states what OpenAI or Anthropic does, so a gap in the gateway shows as a fail on that provider. The Messages rows need a Claude model; other providers refuse that route.',
  scenarios: [
    // ── Chat completions ────────────────────────────────────────────────────
    {
      id: 'contract-chat-basic',
      title: 'Chat: id, created, finish_reason stop and usage',
      why: 'The fields every OpenAI SDK reads from a finished answer: `id` and `created` for logs and de-duplication, `finish_reason` to know the answer is whole, `usage` for billing.',
      surface: 'chat.completions',
      body: (ctx) => chat(ctx, [user('Reply with exactly: pong')]),
      reference: 'openai',
      spends: true,
      expect: {
        status: 200,
        verdict: 'ok',
        bodyPath: {
          id: true,
          created: true,
          object: 'chat.completion',
          'choices.0.message.content': true,
          'choices.0.finish_reason': 'stop',
          'usage.prompt_tokens': true,
          'usage.completion_tokens': true,
        },
      },
    },
    {
      id: 'contract-chat-length',
      title: 'Chat: an answer cut off by max_tokens says finish_reason length',
      why: 'A client that reads `stop` thinks the answer is whole and shows half of it. Each provider has its own word for a cut-off (Anthropic max_tokens, Gemini MAX_TOKENS); the gateway must turn every one into `length` (anthropic.go:622 does).',
      surface: 'chat.completions',
      body: (ctx) => chat(ctx, [user(COUNT)], { max_tokens: 5 }),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', bodyPath: { 'choices.0.finish_reason': 'length' } },
    },
    {
      id: 'contract-chat-length-stream',
      title: 'Chat stream: a cut-off stream says finish_reason length',
      why: 'The same question on a stream. The gateway ends a stream only on stop or tool_calls (stream_parser.go:73) and writes `stop` for any other reason (internal/proxy/streaming.go:55-58), so a cut-off stream reads as complete on every provider.',
      surface: 'chat.completions',
      body: (ctx) => chat(ctx, [user(COUNT)], { max_tokens: 5, stream: true }),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: '"finish_reason":"length"' },
    },
    {
      id: 'contract-chat-stream-usage',
      title: 'Chat stream: include_usage sends usage in a chunk with choices: []',
      why: 'OpenAI sends usage in one last chunk whose `choices` is an empty list. The gateway sends `choices:[{index:0,delta:null}]` instead (internal/proxy/streaming.go:46-54), and a client that reads `choices[0].delta.content` on every chunk crashes on the null.',
      surface: 'chat.completions',
      body: (ctx) =>
        chat(ctx, [user('Reply with exactly: pong')], {
          stream: true,
          stream_options: { include_usage: true },
        }),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: '"choices":[]' },
    },
    {
      id: 'contract-chat-stream-usage-unasked',
      title: 'Chat stream: no usage chunk unless include_usage asks for one',
      why: 'Without `stream_options.include_usage` OpenAI sends no usage chunk, and no chunk ever has `delta: null`. The gateway always asks the provider for usage (openai.go:88) and forwards it as a chunk with `delta: null` (internal/proxy/streaming.go:46-54), so a client that never asked gets a chunk that crashes code reading `choices[0].delta.content`. Finding F-40.',
      surface: 'chat.completions',
      body: (ctx) => chat(ctx, [user('Reply with exactly: pong')], { stream: true }),
      reference: 'openai',
      spends: true,
      expect: {
        status: 200,
        verdict: 'ok',
        contains: 'pong',
        notContains: ['"usage":{', '"delta":null'],
      },
    },
    {
      id: 'contract-chat-tool-call',
      title: 'Chat: a tool call has an id, finish_reason tool_calls and JSON arguments',
      why: 'The shape every agent framework parses: an id to answer with, `tool_calls` as the reason, and the arguments as a JSON string (checked by the escaped `\\"city\\"` key). Vertex partner Claude drops the tools (vertexai.go:561) and answers in text.',
      surface: 'chat.completions',
      body: (ctx) =>
        chat(ctx, [user('What is the weather in Paris right now? Use the tool.')], {
          tools: [WEATHER_TOOL],
        }),
      reference: 'openai',
      spends: true,
      expect: {
        status: 200,
        verdict: 'ok',
        contains: '\\"city\\"',
        bodyPath: {
          'choices.0.finish_reason': 'tool_calls',
          'choices.0.message.tool_calls.0.id': true,
          'choices.0.message.tool_calls.0.type': 'function',
          'choices.0.message.tool_calls.0.function.name': 'get_weather',
        },
      },
    },
    {
      id: 'contract-chat-tool-content-null',
      title: 'Chat: a turn that only calls a tool has content: null',
      why: 'OpenAI returns `content: null` when the model only calls a tool, and clients test for null to tell a tool turn from a text turn. The gateway writes "" instead (content.go:214-216), on every provider.',
      surface: 'chat.completions',
      body: (ctx) =>
        chat(ctx, [user('What is the weather in Paris right now?')], {
          tools: [WEATHER_TOOL],
          tool_choice: 'required',
        }),
      reference: 'openai',
      spends: true,
      expect: {
        status: 200,
        verdict: 'ok',
        bodyPath: {
          'choices.0.message.tool_calls.0.id': true,
          'choices.0.message.content': null,
        },
      },
    },
    {
      id: 'contract-chat-parallel-tools-stream',
      title: 'Chat stream: each streamed tool call carries its index',
      why: 'Streamed tool calls arrive in pieces and the OpenAI SDK joins them by `index`; without it two calls merge into one broken call. Anthropic (anthropic.go:693-701), Bedrock and Vertex (vertexai.go:1954-1978) send no index. `"index":1` is what the second call carries, so a model that makes only one call cannot pass this row.',
      surface: 'chat.completions',
      body: (ctx) =>
        chat(
          ctx,
          [
            user(
              'What is the weather in Paris and in Tokyo right now? Call the tool once for each city, both in this turn.',
            ),
          ],
          { tools: [WEATHER_TOOL], stream: true },
        ),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: '"index":1' },
    },
    {
      id: 'contract-chat-parallel-false-stream',
      title: 'Chat stream: parallel_tool_calls false gives one tool call',
      why: 'With `parallel_tool_calls: false` a client expects one call per turn and answers it before the next. The gateway keeps only the first call on non-stream answers (provider.go:157-165) but not on a stream, so a second call still arrives. The second call would be for Tokyo; the check is on the city because Anthropic, Bedrock and Vertex send no `index` (row above).',
      surface: 'chat.completions',
      body: (ctx) =>
        chat(ctx, [user('Get the weather for Paris and for Tokyo. Start with Paris.')], {
          tools: [WEATHER_TOOL],
          tool_choice: 'required',
          parallel_tool_calls: false,
          stream: true,
        }),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: 'paris', notContains: 'tokyo' },
    },
    {
      id: 'contract-chat-tool-name-dotted',
      title: 'Chat: a tool called files.read comes back with the same name',
      why: "A client finds its handler by the name it declared. Bedrock rewrites `files.read` to `files_read` and never maps it back (bedrock_toolname.go:45-58), so the client gets a call to a tool it never declared. OpenAI and Anthropic refuse dots in a tool name by their own rules, so a 400 on those rows is the provider, not the gateway. Anthropic's 400 comes back as a 502 (anthropic.go:196, proxy/handler.go:1640), which fails here. Gemini allows dots.",
      surface: 'chat.completions',
      body: (ctx) =>
        chat(ctx, [user('Read the file notes.txt with the tool.')], {
          tools: [
            {
              type: 'function',
              function: {
                name: 'files.read',
                description: 'Read a text file by its path.',
                parameters: {
                  type: 'object',
                  properties: { path: { type: 'string' } },
                  required: ['path'],
                },
              },
            },
          ],
          tool_choice: 'required',
        }),
      reference: 'openai',
      spends: true,
      expect: {
        status: 200,
        verdict: 'ok',
        bodyPath: { 'choices.0.message.tool_calls.0.function.name': 'files.read' },
        serverErrorIsFail: true,
      },
    },
    {
      id: 'contract-chat-tool-choice-none',
      title: 'Chat: tool_choice none after a tool result answers in text',
      why: '`tool_choice: "none"` means "answer in words now", usually right after a tool result. Bedrock drops the tools for it (bedrock.go:1181) and then refuses a history that holds tool calls but no tool list. Vertex partner Claude drops tool messages (vertexai.go:561), so it never sees the result.',
      surface: 'chat.completions',
      body: (ctx) => chat(ctx, WEATHER_HISTORY, { tools: [WEATHER_TOOL], tool_choice: 'none' }),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: 'sleet' },
    },
    {
      id: 'contract-chat-n2',
      title: 'Chat: n=2 returns two choices',
      why: '`n` asks for several answers in one call. The Anthropic request is built without it (anthropic.go:266-326), so one answer comes back where two were asked for.',
      surface: 'chat.completions',
      body: (ctx) => chat(ctx, [user('Name one colour.')], { n: 2 }),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', bodyPath: { 'choices.1.message.content': true } },
    },
    {
      id: 'contract-chat-json-schema',
      title: 'Chat: response_format json_schema returns the schema keys',
      why: 'Structured output is how clients get JSON they can parse without guessing. The Anthropic request is built without `response_format` (anthropic.go:266-326), so the model answers in prose. The key is matched escaped (`\\"country\\"`) because it sits inside the content string.',
      surface: 'chat.completions',
      body: (ctx) =>
        chat(ctx, [user('What is the capital of France?')], {
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'capital',
              strict: true,
              schema: {
                type: 'object',
                properties: { city: { type: 'string' }, country: { type: 'string' } },
                required: ['city', 'country'],
                additionalProperties: false,
              },
            },
          },
        }),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: '\\"country\\"' },
    },
    {
      id: 'contract-chat-developer',
      title: 'Chat: a developer message is followed',
      why: 'Newer OpenAI SDKs and agent frameworks send instructions as a `developer` message. Anthropic drops it without a word (anthropic.go:298-323 handles system, user, assistant and tool only), Vertex Gemini passes the role on and is refused (vertexai.go:1722), and Bedrock sends it as a user turn (bedrock.go:1208).',
      surface: 'chat.completions',
      body: (ctx) =>
        chat(ctx, [{ role: 'developer', content: BANANA }, user('What colour is the sky?')]),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: 'banana' },
    },
    {
      id: 'contract-chat-two-system',
      title: 'Chat: both of two system messages are followed',
      why: 'Frameworks stack system messages, a persona and then tool rules. Vertex Gemini keeps only the last one (vertexai.go:1723-1726), so the first is lost. Both words must appear.',
      surface: 'chat.completions',
      body: (ctx) =>
        chat(ctx, [
          { role: 'system', content: 'Always include the word ALPHA in your answer.' },
          { role: 'system', content: 'Always include the word OMEGA in your answer.' },
          user('Say hello.'),
        ]),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: ['alpha', 'omega'] },
    },
    {
      id: 'contract-chat-stop',
      title: 'Chat: a stop sequence ends the answer where it appears',
      why: 'With `stop: ["17"]` the count ends at 16 with finish_reason stop. If the stop sequence is lost, the count runs to max_tokens and ends `length`. Some OpenAI reasoning models refuse `stop` outright; a 400 there is OpenAI\'s own rule.',
      surface: 'chat.completions',
      body: (ctx) => chat(ctx, [user(COUNT)], { stop: ['17'], max_tokens: 300 }),
      reference: 'openai',
      spends: true,
      expect: {
        status: 200,
        verdict: 'ok',
        contains: '15 16',
        bodyPath: { 'choices.0.finish_reason': 'stop' },
      },
    },
    {
      id: 'contract-chat-image',
      title: 'Chat: an image part reaches the model',
      why: 'A small solid red PNG sent as an `image_url` data URL. A model that saw it answers red. Matched as `"red` so the word "filtered" in Azure\'s content-filter fields cannot pass the row. The gateway drops image parts on the way to Anthropic (anthropic.go:303-306 sends text only).',
      surface: 'chat.completions',
      body: (ctx) =>
        chat(ctx, [
          user([
            { type: 'text', text: 'What colour is this image? Answer with one lowercase word.' },
            { type: 'image_url', image_url: { url: RED_PNG } },
          ]),
        ]),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: '"red' },
    },
    {
      id: 'contract-chat-logprobs',
      title: 'Chat: logprobs: true returns logprobs',
      why: 'The request type has no logprobs field (provider.go:224-264), so the setting is dropped on every provider, OpenAI included. Anthropic and Bedrock have no logprobs at all; a 400 saying so would be the honest answer there.',
      surface: 'chat.completions',
      body: (ctx) =>
        chat(ctx, [user('Reply with exactly: pong')], { logprobs: true, top_logprobs: 2 }),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', bodyPath: { 'choices.0.logprobs.content': true } },
    },
    {
      id: 'contract-chat-bad-temperature',
      title: 'Chat: temperature 5 → 400 in the OpenAI error format',
      why: "An out-of-range value is the client's mistake and should come back as a 400 it can read, not a 5xx that SDKs retry. Every Anthropic SDK error comes back as 500 or 502 and is retried (anthropic.go:196, 214, 736; 502 at proxy/handler.go:1640), so a 5xx fails this row.",
      surface: 'chat.completions',
      body: (ctx) => chat(ctx, [user('Reply with exactly: pong')], { temperature: 5 }),
      reference: 'openai',
      spends: true,
      expect: { status: 400, verdict: 'bad-request', envelope: 'openai', serverErrorIsFail: true },
    },

    // ── Responses ───────────────────────────────────────────────────────────
    {
      id: 'contract-responses-basic',
      title: 'Responses: status completed, usage and the answer text',
      why: 'The fields a Responses client reads: `status` to know the answer is whole, `usage` for billing, and the text inside `output`.',
      surface: 'responses',
      body: (ctx) => ({
        model: ctx.model,
        input: 'Reply with exactly: pong',
        max_output_tokens: 256,
      }),
      reference: 'openai',
      spends: true,
      expect: {
        status: 200,
        verdict: 'ok',
        contains: 'pong',
        bodyPath: {
          id: true,
          object: 'response',
          status: 'completed',
          'usage.input_tokens': true,
          'usage.output_tokens': true,
        },
      },
    },
    {
      id: 'contract-responses-incomplete',
      title: 'Responses: an answer cut off by max_output_tokens says incomplete',
      why: 'OpenAI marks a cut-off answer `status: "incomplete"` with the reason. Off OpenAI the gateway answers Responses by translating to chat and back, and the translated answer always says completed (responses_output.go:40, 72, 165).',
      surface: 'responses',
      body: (ctx) => ({ model: ctx.model, input: COUNT, max_output_tokens: 16 }),
      reference: 'openai',
      spends: true,
      expect: {
        status: 200,
        verdict: 'ok',
        bodyPath: { status: 'incomplete', 'incomplete_details.reason': 'max_output_tokens' },
      },
    },
    {
      id: 'contract-responses-developer',
      title: 'Responses: a developer item is followed',
      why: 'Responses takes instructions as a `developer` message item. The Anthropic Responses path sends it on with that role, which Anthropic refuses with a 400.',
      surface: 'responses',
      body: (ctx) => ({
        model: ctx.model,
        max_output_tokens: 256,
        input: [
          responsesMessage('developer', BANANA),
          responsesMessage('user', 'What colour is the sky?'),
        ],
      }),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: 'banana' },
    },
    {
      id: 'contract-responses-tool-output-array',
      title: 'Responses: a function_call_output given as a list of parts is accepted',
      why: 'OpenAI takes a tool result as a string or as a list of content parts. The translated path reads it only as a string (responses_input.go:88), so a list makes the whole input fail to parse.',
      surface: 'responses',
      body: (ctx) => ({
        model: ctx.model,
        max_output_tokens: 256,
        input: [
          responsesMessage('user', 'What is the weather in Paris?'),
          {
            type: 'function_call',
            call_id: 'call_contract_2',
            name: 'get_weather',
            arguments: '{"city":"Paris"}',
          },
          {
            type: 'function_call_output',
            call_id: 'call_contract_2',
            output: [{ type: 'input_text', text: '{"forecast":"sleet"}' }],
          },
        ],
        tools: [
          {
            type: 'function',
            name: 'get_weather',
            description: WEATHER_DESCRIPTION,
            parameters: WEATHER_PARAMS,
          },
        ],
      }),
      reference: 'openai',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: 'sleet' },
    },
    {
      id: 'contract-responses-stream',
      title: 'Responses stream: the message has output_item.added and output_text.done events',
      why: 'SDKs build the answer from the stream events. The translated stream sends no output_item.added, content_part or output_text.done for the message (responses_output.go:149-262), so code waiting for them never finishes.',
      surface: 'responses',
      body: (ctx) => ({
        model: ctx.model,
        input: 'Reply with exactly: pong',
        max_output_tokens: 256,
        stream: true,
      }),
      reference: 'openai',
      spends: true,
      expect: {
        status: 200,
        verdict: 'ok',
        contains: ['response.output_item.added', 'response.output_text.done'],
      },
    },

    // ── Anthropic Messages ──────────────────────────────────────────────────
    {
      id: 'contract-messages-stream',
      title: 'Messages stream: runs from message_start to message_stop',
      why: 'The Anthropic SDK reads a stream as events from message_start to message_stop and treats a stream without message_stop as broken. Only Anthropic and Bedrock models are served on this route (internal/proxy/messages.go:164-174); Vertex partner Claude is refused with a 400.',
      surface: 'messages',
      body: (ctx) => messages(ctx, { stream: true }),
      reference: 'anthropic',
      spends: true,
      expect: {
        status: 200,
        verdict: 'ok',
        contains: ['"type":"message_start"', '"type":"message_stop"'],
      },
    },
    {
      id: 'contract-messages-tool-use',
      title: 'Messages: a tool call ends with stop_reason tool_use',
      why: 'Claude Code and the Anthropic SDK run a tool when `stop_reason` is `tool_use` and read the call from a `tool_use` content block.',
      surface: 'messages',
      body: (ctx) =>
        messages(ctx, {
          messages: [user('What is the weather in Paris right now?')],
          tools: [
            { name: 'get_weather', description: WEATHER_DESCRIPTION, input_schema: WEATHER_PARAMS },
          ],
          tool_choice: { type: 'any' },
        }),
      reference: 'anthropic',
      spends: true,
      expect: {
        status: 200,
        verdict: 'ok',
        contains: '"type":"tool_use"',
        bodyPath: { stop_reason: 'tool_use' },
      },
    },
    {
      id: 'contract-messages-max-tokens',
      title: 'Messages: an answer cut off by max_tokens says stop_reason max_tokens',
      why: 'Claude Code continues a cut-off answer when `stop_reason` is `max_tokens`; any other reason makes it stop with half an answer.',
      surface: 'messages',
      body: (ctx) => messages(ctx, { max_tokens: 5, messages: [user(COUNT)] }),
      reference: 'anthropic',
      spends: true,
      expect: { status: 200, verdict: 'ok', bodyPath: { stop_reason: 'max_tokens' } },
    },
    {
      id: 'contract-messages-system-blocks',
      title: 'Messages: a system prompt given as text blocks is followed',
      why: 'Claude Code sends `system` as a list of text blocks (so it can mark them for caching), not as one string.',
      surface: 'messages',
      body: (ctx) =>
        messages(ctx, {
          system: [{ type: 'text', text: BANANA }],
          messages: [user('What colour is the sky?')],
        }),
      reference: 'anthropic',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: 'banana' },
    },
    {
      id: 'contract-messages-mid-system',
      title: 'Messages: a role "system" message mid-conversation is accepted and followed',
      why: "Anthropic's published Messages API takes user and assistant turns only, so this is a gateway promise, not the provider's. The gateway used to fold such a message into the system prompt for Bedrock and Vertex Haiku, and that fix is reported lost. A pass means it is accepted and followed.",
      surface: 'messages',
      body: (ctx) =>
        messages(ctx, {
          messages: [
            user('Hello.'),
            { role: 'assistant', content: 'Hello! How can I help?' },
            { role: 'system', content: BANANA },
            user('What colour is the sky?'),
          ],
        }),
      reference: 'cloudgov',
      spends: true,
      expect: { status: 200, verdict: 'ok', contains: 'banana' },
    },
  ],
};
