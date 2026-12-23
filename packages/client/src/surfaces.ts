/**
 * The inference surfaces, described once.
 *
 * The console's surface tabs, the default request bodies, the response readers
 * and (later) the scenario runner all read this table, so there is exactly one
 * place that knows where `/v1/responses` lives and what a minimal valid call
 * to it looks like.
 *
 * Deliberately NOT typed request models. A typed SDK would refuse to send
 * `stop` as a string or `content` as an array — which are precisely the calls
 * that expose gateway bugs. Bodies are `unknown` and pass through untouched;
 * the gateway's opinion of them is the result we came for.
 */

export type SurfaceFamily = 'openai' | 'anthropic' | 'utility';

export interface SurfaceSpec {
  id: string;
  label: string;
  path: string;
  method: 'GET' | 'POST';
  family: SurfaceFamily;
  /** Whether the request body carries a `model`. */
  needsModel: boolean;
  /** One line on what this endpoint is for, shown under the tab. */
  docs: string;
  /** A minimal body that should succeed, given a model and a prompt. */
  sample: (model: string, prompt: string) => unknown;
}

const chatSample = (model: string, prompt: string): unknown => ({
  model,
  messages: [{ role: 'user', content: prompt }],
  max_tokens: 128,
});

/**
 * The surfaces under test.
 *
 * Narrowed 2026-09-02 to chat completions, responses and the MCP endpoints.
 * Text completions, embeddings and moderations were removed: the gateway is not
 * being held to those, so testing them produced findings nobody was going to
 * act on.
 *
 * The Anthropic Messages surface came BACK on 2026-12-23. It is what Claude
 * Code, Claude Desktop and the Anthropic SDK send, the gateway smart-routes it
 * since 2026-12-14, and it was the biggest coverage gap in FINDINGS. Keep this
 * table identical to `SURFACES` in the engine's `surfaces.py` (minus `sample`):
 * the engine's test suite compares the two.
 *
 * One thing was genuinely lost with `moderations`: it was the only endpoint
 * that returned the FLAT `{"error":"string"}` envelope, which is the shape no
 * OpenAI SDK can parse. The classifier still recognises that envelope — it also
 * appears on guardrail blocks on chat completions, which IS in scope — so the
 * detection is kept and only the endpoint is gone. See `classify.ts`.
 */
export const SURFACES: readonly SurfaceSpec[] = [
  {
    id: 'chat.completions',
    label: 'Chat Completions',
    path: '/v1/chat/completions',
    method: 'POST',
    family: 'openai',
    needsModel: true,
    docs: 'The call almost every customer makes. OpenAI SDK default.',
    sample: chatSample,
  },
  {
    id: 'responses',
    label: 'Responses',
    path: '/v1/responses',
    method: 'POST',
    family: 'openai',
    needsModel: true,
    docs: "OpenAI's newer surface. Different request and response shape from chat.",
    sample: (model, prompt) => ({ model, input: prompt, max_output_tokens: 128 }),
  },
  {
    id: 'messages',
    label: 'Anthropic Messages',
    path: '/v1/messages',
    method: 'POST',
    family: 'anthropic',
    needsModel: true,
    docs: 'What Claude Code, Claude Desktop and the Anthropic SDK send. Claude models only.',
    // `max_tokens` is REQUIRED on this API, unlike chat where it is optional.
    sample: chatSample,
  },
  {
    id: 'mcp.servers',
    label: 'MCP servers',
    path: '/v1/mcp/servers',
    method: 'GET',
    family: 'utility',
    needsModel: false,
    docs: "The MCP servers this key is entitled to, with each tool's effective policy.",
    sample: () => ({}),
  },
  {
    id: 'mcp.aggregate',
    label: 'MCP aggregate',
    path: '/v1/mcp',
    method: 'POST',
    family: 'utility',
    needsModel: false,
    docs: 'Streamable HTTP, JSON-RPC. What Cursor, Claude Desktop and the MCP SDKs speak.',
    sample: () => ({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  },
];

/**
 * Endpoints the lab CALLS but does not test.
 *
 * The scope is chat completions, responses and messages (plus the MCP surface). The token
 * counter is not in that scope and is not a tab — but it is kept because it is
 * the only way to probe the `allowedModels` gate for FREE: it resolves and
 * authorises a model without generating a single token. Deleting it to tidy the
 * surface list would have made a working free test cost money, which is a bad
 * trade for a shorter list.
 *
 * `surfaceById` resolves these too, so callers do not care which list a spec
 * came from. They simply never appear in the UI.
 */
export const INSTRUMENTS: readonly SurfaceSpec[] = [
  {
    id: 'tokens.count',
    label: 'Count Tokens',
    path: '/v1/tokens/count',
    method: 'POST',
    family: 'utility',
    needsModel: true,
    docs: 'Gateway-specific counter. Request shape is undocumented — probing it is the point.',
    sample: chatSample,
  }
];

export function surfaceById(id: string): SurfaceSpec | undefined {
  return SURFACES.find((s) => s.id === id) ?? INSTRUMENTS.find((s) => s.id === id);
}

/**
 * Which surfaces can stream. Kept as one set rather than a field on every spec
 * so there is a single line to change when a surface gains streaming.
 */
const STREAMABLE = new Set(['chat.completions', 'responses', 'messages', 'completions']);

export function isStreamable(spec: SurfaceSpec): boolean {
  return STREAMABLE.has(spec.id);
}

export const STREAMING_SURFACES: readonly SurfaceSpec[] = SURFACES.filter(isStreamable);

/**
 * Turns a body into its streaming form.
 *
 * `stream: true` is universal across both families. `stream_options` is
 * OpenAI-only, and only on chat completions — asking for it elsewhere is how
 * you get a 400 that looks like a gateway bug but is your own request.
 */
export function withStreaming(
  spec: SurfaceSpec,
  body: unknown,
  includeUsage = false,
): unknown {
  const base =
    typeof body === 'object' && body !== null && !Array.isArray(body)
      ? { ...(body as Record<string, unknown>) }
      : {};
  base['stream'] = true;
  if (includeUsage && spec.id === 'chat.completions') {
    base['stream_options'] = { include_usage: true };
  }
  return base;
}

// ── Reading responses ────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Concatenates the text parts of an Anthropic-style content array. */
function joinContentParts(parts: unknown): string | undefined {
  if (!Array.isArray(parts)) return undefined;
  const texts = parts
    .filter(isRecord)
    .map((part) => str(part['text']))
    .filter((t): t is string => t !== undefined);
  return texts.length > 0 ? texts.join('') : undefined;
}

export interface SurfaceOutput {
  /** The assistant text, when the surface produced one. */
  text?: string;
  /** A short description when there is no text to show (embeddings, counts). */
  note?: string;
  finishReason?: string;
}

/**
 * Pulls the human-readable result out of whichever response shape came back.
 * Every step is defensive: a shape change is a finding to display, not a crash.
 */
export function readOutput(surfaceId: string, body: unknown): SurfaceOutput {
  if (!isRecord(body)) return {};

  if (surfaceId === 'chat.completions') {
    const choices = body['choices'];
    if (!Array.isArray(choices) || choices.length === 0) return {};
    const first = choices[0];
    if (!isRecord(first)) return {};
    const message = first['message'];
    const text = isRecord(message)
      ? (str(message['content']) ?? joinContentParts(message['content']))
      : undefined;
    const out: SurfaceOutput = {};
    if (text !== undefined) out.text = text;
    const finish = str(first['finish_reason']);
    if (finish !== undefined) out.finishReason = finish;
    if (choices.length > 1) out.note = `${choices.length} choices returned; showing the first.`;
    return out;
  }

    if (surfaceId === 'responses') {
    // Two shapes in the wild: a convenience `output_text`, or the structured
    // `output[].content[].text`.
    const direct = str(body['output_text']);
    if (direct !== undefined) return { text: direct };
    const output = body['output'];
    if (Array.isArray(output)) {
      const chunks: string[] = [];
      for (const item of output) {
        if (!isRecord(item)) continue;
        const joined = joinContentParts(item['content']);
        if (joined !== undefined) chunks.push(joined);
      }
      if (chunks.length > 0) return { text: chunks.join('') };
    }
    const status = str(body['status']);
    return status !== undefined ? { note: `status: ${status}` } : {};
  }

  if (surfaceId === 'messages') {
    // Anthropic: `content[]` blocks, of which only `text` blocks are prose. A
    // turn that only calls tools has no text block at all, and that is said
    // rather than shown as an empty answer.
    const content = body['content'];
    const out: SurfaceOutput = {};
    if (Array.isArray(content)) {
      const texts = content
        .filter(isRecord)
        .filter((block) => block['type'] === 'text')
        .map((block) => str(block['text']))
        .filter((t): t is string => t !== undefined);
      if (texts.length > 0) {
        out.text = texts.join('');
      } else {
        const tools = content.filter((b) => isRecord(b) && b['type'] === 'tool_use').length;
        if (tools > 0) out.note = `${String(tools)} tool_use block(s), no text.`;
      }
    }
    const stop = str(body['stop_reason']);
    if (stop !== undefined) out.finishReason = stop;
    return out;
  }

  if (surfaceId === 'tokens.count') {
    const keys = ['input_tokens', 'token_count', 'tokens', 'count', 'total_tokens'];
    for (const key of keys) {
      const value = body[key];
      if (typeof value === 'number') return { note: `${key}: ${value}` };
    }
    return {};
  }

    return {};
}

export interface UsageSummary {
  input?: number;
  output?: number;
  total?: number;
  /** Anything else the gateway reported, kept verbatim for the inspector. */
  raw: unknown;
}

/**
 * Normalises token usage across naming schemes: OpenAI reports
 * prompt/completion, Anthropic reports input/output. The console shows one row
 * either way.
 */
export function readUsage(body: unknown): UsageSummary | undefined {
  if (!isRecord(body)) return undefined;
  const usage = body['usage'];
  if (!isRecord(usage)) return undefined;

  const num = (key: string): number | undefined =>
    typeof usage[key] === 'number' ? (usage[key] as number) : undefined;

  const input = num('prompt_tokens') ?? num('input_tokens');
  const output = num('completion_tokens') ?? num('output_tokens');
  const total = num('total_tokens') ?? (input !== undefined && output !== undefined ? input + output : undefined);

  const summary: UsageSummary = { raw: usage };
  if (input !== undefined) summary.input = input;
  if (output !== undefined) summary.output = output;
  if (total !== undefined) summary.total = total;
  return summary;
}


import type { ExchangeMode } from './types.js';

/**
 * Which client can be pointed at a given surface.
 *
 * Moved here from `adapters.ts` on 2026-09-08. It is a per-surface lookup and
 * this is where the per-surface facts live — but the reason for the move is
 * structural rather than tidiness. The web imports this function; importing it
 * from `adapters.ts` bound the browser build, in the static import graph, to the
 * module that loads the real `openai` and `@anthropic-ai/sdk` packages, and
 * through it to transport, classify, redact, signal and sse. The bundler
 * tree-shakes all of that away, so nothing shipped that should not have — but a
 * static edge is still what makes a module un-deletable, and 876 lines could not
 * be removed while this edge existed.
 */
/** Surfaces each vendor SDK can actually reach, by our surface id. */
export const OPENAI_SDK_SURFACES = ['chat.completions', 'responses'] as const;


/**
 * Surfaces the Anthropic SDK can be pointed at.
 *
 * Was empty from 2026-09-02, when `/v1/messages` left the tested scope; the
 * adapter was kept because it is the only thing that can show what
 * `@anthropic-ai/sdk` extracts from an error. The surface came back on
 * 2026-12-23 and this is the line that switched it on again. Its first finding
 * still stands: a 401 on /v1/messages is answered in the OPENAI envelope, so
 * the SDK reads no type and no code (FINDINGS F-18). Mirrors
 * `ANTHROPIC_SDK_SURFACES` in the engine's `surfaces.py`.
 */
export const ANTHROPIC_SDK_SURFACES: readonly string[] = ['messages'];

/**
 * The clients each surface can be sent with, besides `raw`, in the order the UI
 * offers them. For chat completions and responses these are the clients our
 * docs tell customers they can use, with the docs' order (cloudgov-ui
 * models/model-samples.ts, CLIENTS and CLIENTS_FOR): every one for chat
 * completions, four for responses. Messages keeps the Anthropic SDK in Node and
 * Python. Mirrors `CLIENT_MODES` in the engine's `surfaces.py` — same modes,
 * same order; a test there compares the two.
 */
export const CLIENT_MODES: Readonly<Record<string, readonly ExchangeMode[]>> = {
  'chat.completions': [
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
  ],
  responses: ['openai-python', 'openai-sdk', 'curl', 'requests'],
  messages: ['anthropic-sdk', 'anthropic-python'],
};

/**
 * Clients whose docs sample does not stream, so they send the request without
 * streaming whatever the body says (`noStream` in the docs' CLIENTS). Mirrors
 * NO_STREAM_MODES in the engine's frameworks.py and cliclients.py together.
 */
export const NO_STREAM_MODES: readonly ExchangeMode[] = ['go-openai', 'crewai', 'openai-agents'];

/**
 * The clients that can send this surface: `raw`, the lab's own baseline, first,
 * then `CLIENT_MODES`. Mirrors `sdk_modes_for` in the engine's `surfaces.py`.
 */
export function sdkModesFor(surfaceId: string): ExchangeMode[] {
  return ['raw', ...(CLIENT_MODES[surfaceId] ?? [])];
}
