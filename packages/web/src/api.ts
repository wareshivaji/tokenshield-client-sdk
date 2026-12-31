import { readGatewayKinds, SSEParser } from '@tokenshield/client';
import type {
  AuthScheme,
  PromptResult,
  PromptSurfaceId,
  Exchange,
  ExchangeSummary,
  GatewayKind,
  KeyKind,
  LabKeyRef,
  LabProfile,
  MarkerKind,
  ModelInfo,
  PreflightResult,
  MintedKeySummary,
  SdkMode,
  SdkOutcome,
  McpServer,
  GatewayColumnSummary,
  McpTool,
  ScenarioProbe,
  ScenarioReport,
  ScenarioResult,
  SendClientId,
  StreamChunk,
  ToolTurn,
  Verdict,
} from '@tokenshield/client';

export interface TargetRef {
  profileId: string;
  keyAlias: string | null;
  /**
   * How the credential is sent. Undefined for a gateway other than TokenShield:
   * left out of the request, so the engine uses that gateway's own key header.
   */
  scheme: AuthScheme | undefined;
}

/*
 * Web-local extensions of the client types.
 *
 * The engine is gaining workload identity (WIF) credentials, a `credential`
 * stamp on every exchange and a usage-record lookup. The client package is
 * changing in parallel, so the new fields are declared here as OPTIONAL
 * additions rather than edits to its types: an engine that does not send them
 * yet leaves them undefined, and every reader treats undefined as "not
 * supported yet" instead of failing.
 */

/** Where a workload identity token comes from. `token` is a pasted raw token. */
export type WifProvider = 'aws' | 'gcp' | 'azure' | 'token';

/** A cloud the engine can sign in with to make a token itself. */
export type WifCloud = Exclude<WifProvider, 'token'>;

export interface WifInfo {
  provider: WifProvider;
  audience: string | null;
  subject: string | null;
}

/** A credential the engine holds: an API, management or admin key, or a WIF identity. */
export type LabKey = Omit<LabKeyRef, 'kind'> & { kind: KeyKind | 'wif'; wif?: WifInfo };

/**
 * `usageLookup` says whether the engine can read this gateway's usage records.
 * `kind` is the gateway kind (absent = `tokenshield`); `headerNames` are the
 * extra headers set on it, by name only — their values are never sent back.
 */
export type LabTargetProfile = LabProfile & {
  usageLookup?: boolean;
  kind?: string;
  headerNames?: string[];
};

/** How an exchange was signed in. Absent on engines older than WIF support. */
export interface CredentialInfo {
  kind: 'api_key' | 'wif';
  provider?: WifProvider;
}

/** A response header or body fact worth showing for a gateway other than TokenShield. */
export interface GatewayFact {
  name: string;
  value: string;
}

/**
 * `gatewayFacts`: what the gateway's own headers said (and OpenRouter's cost).
 * `client` / `clientVersion`: set when the Playground sent it through an SDK.
 */
export type LabExchange = Exchange & {
  credential?: CredentialInfo;
  gatewayFacts?: GatewayFact[];
  client?: SendClientId;
  clientVersion?: string | null;
};

/** A log row. `credentialKind` is null when no credential was presented. */
export type LabExchangeSummary = ExchangeSummary & {
  credentialKind?: CredentialInfo['kind'] | null;
};

/** A key the target bar can select: anything that signs a gateway call. */
export function isCallKey(key: LabKey): boolean {
  return key.kind === 'api' || key.kind === 'wif';
}

const WIF_PROVIDER_LABEL: Record<WifProvider, string> = {
  aws: 'AWS',
  gcp: 'GCP',
  azure: 'Azure',
  token: 'Token',
};

export function wifProviderLabel(provider: string | undefined): string {
  return WIF_PROVIDER_LABEL[provider as WifProvider] ?? provider ?? 'Unknown';
}

/** "Signed in with" wording for an exchange's credential stamp. */
export function credentialLabel(credential: CredentialInfo): string {
  if (credential.kind === 'api_key') return 'API key';
  if (credential.provider === 'token') return 'Pasted token';
  return `${wifProviderLabel(credential.provider)} workload identity`;
}

export interface LabConfigResponse {
  profiles: LabTargetProfile[];
  keys: LabKey[];
  defaults: { profileId: string; keyAlias: string | null };
  warnings: string[];
  envFile: string;
  envFileFound: boolean;
  historyLimit: number;
  /**
   * Installed version of each vendor SDK the engine can drive, by mode. `null`
   * means not installed. Absent on an engine that predates the Python SDKs.
   */
  sdkVersions?: Partial<Record<SdkMode, string | null>>;
}

// ── Usage record (OTEL) ─────────────────────────────────────────────────────

export type UsageLookupStatus = 'found' | 'pending' | 'not_recorded' | 'not_configured' | 'error';

export interface UsageSpan {
  timestamp: string | null;
  durationMs: number | null;
  statusCode: string | null;
  statusMessage: string | null;
  spanName: string | null;
  endpoint: string | null;
  provider: string | null;
  requestModel: string | null;
  responseModel: string | null;
  httpStatus: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  costUsd: number | null;
  authMethod: string | null;
  attributes?: Record<string, string>;
}

export interface UsageCheck {
  name: string;
  ok: boolean | null;
  expected: string | null;
  actual: string | null;
}

export interface UsageLookupResult {
  status: UsageLookupStatus;
  message: string;
  requestId: string | null;
  table: string;
  waitedMs: number;
  span: UsageSpan | null;
  checks?: UsageCheck[];
}

// ── Errors ──────────────────────────────────────────────────────────────────

/** The engine could not build a workload identity token for the selected alias. */
export const WIF_TOKEN_UNAVAILABLE = 'wif_token_unavailable';

/** The selected gateway does not have what was asked for. Nothing was sent. */
export const NOT_AVAILABLE_FOR_GATEWAY = 'not_available_for_gateway';

/**
 * An error the engine answered with, as opposed to a network failure.
 *
 * Most engine errors are `{"error": "<sentence>"}`. Newer ones are
 * `{"error": "<code>", "message": "<sentence>"}`, so when both are present the
 * sentence is what a person reads and the code is what the UI branches on. A
 * `code` field, when sent, is the code whatever `error` holds.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function errorFromBody(parsed: unknown, status: number, fallback: string): ApiError {
  const body = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as {
    error?: unknown;
    message?: unknown;
    detail?: unknown;
    code?: unknown;
  };
  const explicit = typeof body.code === 'string' ? body.code : undefined;
  const code = typeof body.error === 'string' ? body.error : undefined;
  const sentence = typeof body.message === 'string' ? body.message : undefined;
  if (sentence !== undefined) return new ApiError(sentence, status, explicit ?? code);
  if (code !== undefined) return new ApiError(code, status, explicit);
  if (typeof body.detail === 'string') return new ApiError(body.detail, status, explicit);
  return new ApiError(fallback, status, explicit);
}

async function readApiError(res: Response): Promise<ApiError> {
  const text = await res.text();
  const fallback = `${res.status} ${res.statusText}`;
  try {
    return errorFromBody(JSON.parse(text), res.status, fallback);
  } catch {
    return new ApiError(text.length > 0 ? text : fallback, res.status);
  }
}

/** Anything caught, as an Error the UI can show. */
export function asError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

// ── Response shapes ─────────────────────────────────────────────────────────

/** Preflight minus the exchange bodies — the log fetches those on demand. */
export type PreflightResponse = Omit<PreflightResult, 'exchanges'> & { exchangeIds: string[] };

export interface MintResult {
  ok: boolean;
  key?: MintedKeySummary;
  verdict?: Verdict;
  status?: number | null;
  exchangeId: string;
}

export interface BurstResult {
  attempted: number;
  requested: number;
  /** Set when the burst gave up because the gateway was broken, not limiting. */
  abandoned: string | null;
  firstRejectedAt: number | null;
  elapsedMs: number;
  statuses: number[];
  verdict: Verdict | null;
  retryAfterSeconds: number | null;
  rejectedExchangeId: string | null;
  firstExchangeId: string | null;
}

export interface ProbeResult {
  results: Array<{
    model: string;
    status: number | null;
    verdict: string;
    code?: string;
    detail: string;
    exchangeId: string;
  }>;
}

export interface ToolLoopResult {
  surfaceId: string;
  wrongToolShape: boolean;
  turns: ToolTurn[];
  offered: string[];
  executed: Array<{ name: string; result: unknown }>;
  calledNothing: boolean;
  /** The gateway answered a client tool on the model's behalf. */
  swallowed: boolean;
  finalText: string | null;
}

export interface McpBrowseResult {
  servers: {
    status: number | null;
    verdict: Verdict;
    /** Typed by the SDK, so the UI can show the policy per tool. */
    parsed: McpServer[];
    body: unknown;
    exchangeId: string;
  };
  tools: {
    status: number | null;
    verdict: Verdict;
    parsed: McpTool[];
    body: unknown;
    exchangeId: string;
  };
}

/** What `POST /api/scenarios/export` with `{"format": "poc"}` answers. */
export type PocExportResult = Record<string, unknown> & {
  jsonPath?: string;
  mdPath?: string;
  csvPath?: string;
  summary?: Array<
    GatewayColumnSummary & { label: string; kind: string; kindLabel: string; model: string }
  >;
};

export interface RunsResponse {
  total: number;
  capacity: number;
  exchanges: LabExchangeSummary[];
}

async function json<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (res.status === 204) return undefined as T;
  if (!res.ok) throw await readApiError(res);
  return (await res.json()) as T;
}

/** An `error` frame from one of the relays, read the same way as an HTTP error body. */
function relayError(parsed: unknown, fallback: string): ApiError {
  return errorFromBody(parsed, 0, fallback);
}

/**
 * Streams a call through the backend relay.
 *
 * The relay speaks SSE, so this parses it with the SDK's own `SSEParser` — the
 * same machine the backend used on the gateway's stream. One parser, one set
 * of edge cases (CRLF frames, multi-byte characters split across reads).
 *
 * Aborting the fetch closes the request, which the backend sees and propagates
 * to the gateway.
 */
async function streamSurface(
  body: TargetRef & { surfaceId: string; body: unknown },
  handlers: {
    onChunk: (chunk: StreamChunk) => void;
    onDone: (exchange: LabExchange) => void;
    onError: (error: Error) => void;
    signal?: AbortSignal;
  },
): Promise<void> {
  const res = await fetch('/api/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...(handlers.signal !== undefined ? { signal: handlers.signal } : {}),
  });

  if (!res.ok) {
    handlers.onError(await readApiError(res));
    return;
  }
  if (res.body === null) {
    handlers.onError(new Error('The relay returned no body.'));
    return;
  }

  const parser = new SSEParser();
  const reader = res.body.getReader();

  const dispatch = (frames: StreamChunk[]): void => {
    for (const frame of frames) {
      if (frame.event === 'chunk') handlers.onChunk(frame.parsed as StreamChunk);
      else if (frame.event === 'done') handlers.onDone(frame.parsed as LabExchange);
      else if (frame.event === 'error') handlers.onError(relayError(frame.parsed, 'Relay error'));
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value !== undefined) dispatch(parser.push(value, 0));
  }
  dispatch(parser.flush(0));
}

/**
 * Runs a suite, reading results as they land.
 *
 * Same relay shape as the streaming page, parsed with the same SDK SSEParser —
 * so a suite of thirty scenarios shows progress instead of a spinner.
 */
async function runScenarios(
  body: {
    suiteId: string;
    /**
     * A target's own `model` is for Compare gateways: when every target has
     * one, the engine runs each target on its model and ignores `models`.
     */
    targets: Array<TargetRef & { label: string; model?: string }>;
    model: string;
    /** Set only when the suite runs on more than one model. */
    models?: string[];
    /** Set only for a suite that hides a test value. */
    markerKind?: MarkerKind;
    embedModel: string;
    paceMs: number;
    includeSpending: boolean;
  },
  handlers: {
    onStart: (s: { total: number; skippedSpending: number }) => void;
    onResult: (r: ScenarioResult) => void;
    onDone: (report: ScenarioReport) => void;
    onError: (error: Error) => void;
    signal?: AbortSignal;
  },
): Promise<void> {
  const res = await fetch('/api/scenarios/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...(handlers.signal !== undefined ? { signal: handlers.signal } : {}),
  });
  if (!res.ok || res.body === null) {
    handlers.onError(await readApiError(res));
    return;
  }

  const parser = new SSEParser();
  const reader = res.body.getReader();
  const dispatch = (frames: StreamChunk[]): void => {
    for (const f of frames) {
      if (f.event === 'start')
        handlers.onStart(f.parsed as { total: number; skippedSpending: number });
      else if (f.event === 'result') handlers.onResult(f.parsed as ScenarioResult);
      else if (f.event === 'done') handlers.onDone(f.parsed as ScenarioReport);
      else if (f.event === 'error') handlers.onError(relayError(f.parsed, 'Suite error'));
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value !== undefined) dispatch(parser.push(value, 0));
  }
  dispatch(parser.flush(0));
}

export interface PromptCaseInfo {
  id: string;
  title: string;
  why: string;
  prompt: string;
  system?: string;
  maxTokens: number;
  useMcp: boolean;
  tools: string;
  expect: Record<string, unknown>;
}

/**
 * One suite as `/api/scenarios/suites` reports it.
 *
 * Deliberately NOT the client package's `Scenario` type. That one carries a
 * `body: (ctx) => ...` closure and an `expect`, which are the engine's business
 * and do not survive JSON. What the page needs is what the endpoint already
 * sends, and keeping the two apart is what lets the engine move languages
 * without the UI noticing.
 */
export interface ScenarioSuiteInfo {
  id: string;
  title: string;
  description: string;
  scenarios: Array<{
    id: string;
    title: string;
    why: string;
    surface: string;
    spends: boolean;
    reference: string;
    landmine?: string;
    notImplemented?: string;
    probe?: ScenarioProbe;
  }>;
}

export interface PromptCatalogue {
  mcpServerUrl: string;
  /** Whatever the engine supports — not assumed to be only chat and responses. */
  surfaces: PromptSurfaceId[];
  cases: PromptCaseInfo[];
}

export interface PromptDryRun {
  dryRun: true;
  model: string;
  estimate: { calls: number; maxOutputTokens: number };
  requests: Array<{ caseId: string; surface: PromptSurfaceId; path: string; body: unknown }>;
}

export async function runPrompts(
  body: Record<string, unknown>,
  handlers: {
    onStart: (info: {
      total: number;
      model: string;
      estimate: { calls: number; maxOutputTokens: number };
    }) => void;
    onResult: (result: PromptResult) => void;
    onDone: () => void;
    onError: (error: Error) => void;
    signal?: AbortSignal;
  },
): Promise<void> {
  const res = await fetch('/api/prompts/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...(handlers.signal !== undefined ? { signal: handlers.signal } : {}),
  });
  if (!res.ok || res.body === null) {
    handlers.onError(await readApiError(res));
    return;
  }

  const parser = new SSEParser();
  const reader = res.body.getReader();
  const dispatch = (frames: StreamChunk[]): void => {
    for (const f of frames) {
      if (f.event === 'start') {
        handlers.onStart(
          f.parsed as {
            total: number;
            model: string;
            estimate: { calls: number; maxOutputTokens: number };
          },
        );
      } else if (f.event === 'result') handlers.onResult(f.parsed as PromptResult);
      else if (f.event === 'done') handlers.onDone();
      else if (f.event === 'error') handlers.onError(relayError(f.parsed, 'Prompt run error'));
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value !== undefined) dispatch(parser.push(value, 0));
  }
  dispatch(parser.flush(0));
}

export const api = {
  scenarioSuites: () => json<ScenarioSuiteInfo[]>('/api/scenarios/suites'),

  promptCases: () => json<PromptCatalogue>('/api/prompts/cases'),

  promptDryRun: (body: Record<string, unknown>) =>
    json<PromptDryRun>('/api/prompts/run', {
      method: 'POST',
      body: JSON.stringify({ ...body, dryRun: true }),
    }),

  config: () => json<LabConfigResponse>('/api/config'),

  /** The gateway kinds the engine knows (docs/GATEWAYS.md Part 2). Read once. */
  gatewayKinds: async (): Promise<GatewayKind[]> =>
    readGatewayKinds(await json<unknown>('/api/gateway-kinds')),

  /**
   * `kind` must be a known kind id (absent = tokenshield). `headers` are the
   * kind's optional, non-secret headers — keys go in credentials, never here.
   */
  addProfile: (body: {
    label: string;
    baseUrl: string;
    kind?: string;
    headers?: Record<string, string>;
  }) =>
    json<LabTargetProfile>('/api/targets/profiles', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  removeProfile: (id: string) =>
    json<void>(`/api/targets/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  /**
   * The pasted secret goes over loopback once and is never returned. For kind
   * `wif` the secret is a raw workload identity token.
   */
  addKey: (body: { alias: string; secret: string; kind: KeyKind | 'wif' }) =>
    json<LabKey & { warning?: string }>('/api/targets/keys', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /**
   * The engine signs in with the cloud login on its own machine, keeps the
   * identity as a session key (a new token whenever the last one is about to
   * expire), and returns the first token once, for copying.
   */
  makeWifToken: (body: {
    alias: string;
    provider: WifCloud;
    audience: string;
    subject: string;
    region?: string;
  }) =>
    json<LabKey & { token: string; tokenMasked: string }>('/api/targets/wif', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  removeKey: (alias: string) =>
    json<void>(`/api/targets/keys/${encodeURIComponent(alias)}`, { method: 'DELETE' }),

  preflight: (body: TargetRef) =>
    json<PreflightResponse>('/api/preflight', { method: 'POST', body: JSON.stringify(body) }),

  /** Free - one GET /v1/models. Whether it filters by the key is unverified; see FINDINGS.md #13. */
  models: (body: TargetRef) =>
    json<{ models: ModelInfo[]; exchangeId: string; verdict: Verdict }>('/api/models', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /**
   * The one call that spends money. Body is forwarded verbatim. `sessionId` (a
   * Playground conversation) goes to the gateway as X-Session-Id, or the
   * gateway kind's own session header. `client` sends it through one SDK
   * instead of raw HTTP; left out, it is raw, exactly as before.
   */
  callSurface: (
    body: TargetRef & {
      surfaceId: string;
      body: unknown;
      sessionId?: string;
      client?: Exclude<SendClientId, 'raw'>;
    },
  ) => json<LabExchange>('/api/exchange', { method: 'POST', body: JSON.stringify(body) }),

  streamSurface,

  /** The same body through several clients, run sequentially on the server. */
  compare: (
    body: TargetRef & {
      surfaceId: string;
      body: unknown;
      modes: SdkMode[];
      maxRetries: number;
    },
  ) =>
    json<{ surfaceId: string; outcomes: SdkOutcome[] }>('/api/compare', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** Mints a cg-ak- key. The raw value stays in the backend; this returns a mask. */
  mintKey: (body: TargetRef & { managementAlias: string; request: unknown }) =>
    json<MintResult>('/api/keys/mint', { method: 'POST', body: JSON.stringify(body) }),

  /** Bursts GET /v1/models until the limiter refuses. Free — no provider call. */
  burst: (body: TargetRef & { count: number }) =>
    json<BurstResult>('/api/governance/burst', { method: 'POST', body: JSON.stringify(body) }),

  /** Probes model permission with the non-generating token counter. Free. */
  probeModels: (body: TargetRef & { models?: string[] }) =>
    json<ProbeResult>('/api/governance/probe-models', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  /** A full client-declared tool conversation, on either surface. Spends. */
  toolLoop: (
    body: TargetRef & {
      model: string;
      prompt: string;
      tools: string[];
      toolChoice: string;
      surfaceId: string;
      wrongToolShape: boolean;
    },
  ) => json<ToolLoopResult>('/api/tools/loop', { method: 'POST', body: JSON.stringify(body) }),

  /** Probe one registered MCP server with its stored credential, server-side. */
  mcpTest: (body: TargetRef & { server: string }) =>
    json<LabExchange>('/api/mcp/test', { method: 'POST', body: JSON.stringify(body) }),

  /** Servers and tools this key can see. Free. */
  mcpBrowse: (body: TargetRef) =>
    json<McpBrowseResult>('/api/mcp/browse', { method: 'POST', body: JSON.stringify(body) }),

  /** tools/list over the Streamable-HTTP aggregate, as an MCP client would. */
  mcpAggregate: (body: TargetRef) =>
    json<LabExchange>('/api/mcp/aggregate', { method: 'POST', body: JSON.stringify(body) }),

  /** Call one MCP tool through the gateway, no model involved. The tool really runs. */
  mcpCall: (body: TargetRef & { server: string; name: string; arguments: unknown }) =>
    json<LabExchange>('/api/mcp/call', { method: 'POST', body: JSON.stringify(body) }),

  runScenarios,

  /** Writes the last report to out/ as JSON and Markdown. The only disk write. */
  exportReport: () =>
    json<{ jsonPath: string; mdPath: string }>('/api/scenarios/export', { method: 'POST' }),

  /**
   * Writes a POC report for the last run (a Compare gateways run) to out/: JSON,
   * Markdown and CSV. The engine builds the per-gateway summary from its own
   * last report; the page shows every `...Path` field it gets back.
   */
  exportPoc: () =>
    json<PocExportResult>('/api/scenarios/export', {
      method: 'POST',
      body: JSON.stringify({ format: 'poc' }),
    }),

  runs: (limit = 50) => json<RunsResponse>(`/api/runs?limit=${limit}`),

  exchange: (id: string) => json<LabExchange>(`/api/runs/${id}`),

  /**
   * The gateway's usage record (OTEL span) for one exchange. Read only — the
   * engine queries ClickHouse and writes nothing. It waits briefly for the
   * record to land, so this can take a few seconds.
   */
  usageLookup: (exchangeId: string) =>
    json<UsageLookupResult>('/api/usage/lookup', {
      method: 'POST',
      body: JSON.stringify({ exchangeId }),
    }),
};
