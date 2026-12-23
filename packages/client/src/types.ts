/**
 * The vocabulary of the lab.
 *
 * Everything the SDK does produces exactly one `Exchange`. The backend stores
 * them, the UI renders them, the scenario runner asserts on them. Keeping one
 * record type means a call made from the Playground, from a scenario and from
 * a vendor SDK adapter are all directly comparable.
 */

/** A gateway deployment we can point at. */
export interface Profile {
  id: string;
  label: string;
  /** No `/v1` suffix — each surface appends its own path. */
  baseUrl: string;
}

/**
 * Where a target came from. `file` entries are declared in `.env.local` and
 * survive a restart; `session` entries were typed into the console and live
 * only in the backend's memory. The distinction is shown in the UI because
 * losing a target on restart should never be a surprise.
 */
export type TargetSource = 'file' | 'session';

export interface LabProfile extends Profile {
  source: TargetSource;
  /** The engine can read this gateway's OTEL usage records (a read-only ClickHouse is set up). */
  usageLookup?: boolean;
}

/** `wif` is a workload identity sign-in: the engine builds a token instead of holding a key. */
export type KeyKind = 'api' | 'management' | 'admin' | 'wif';

/** Where a workload identity token comes from. `token` is a pasted raw token. */
export type WifProvider = 'aws' | 'gcp' | 'azure' | 'token';

/** The public half of a workload identity sign-in. `subject` is what it signs in as: an AWS profile, a service account, an app id. */
export interface WifRef {
  provider: WifProvider;
  audience: string | null;
  subject: string | null;
}

/** What the UI is allowed to know about a credential. Never the raw value. */
export interface KeyRef {
  alias: string;
  kind: KeyKind;
  masked: string;
  /** Only on `kind: 'wif'`. */
  wif?: WifRef;
}

export interface LabKeyRef extends KeyRef {
  source: TargetSource;
}

/** How an exchange signed in, and what the gateway should record as its auth method. */
export interface ExchangeCredential {
  kind: 'api_key' | 'wif';
  provider?: WifProvider;
  authMethod?: 'api_key' | 'workload_identity' | 'federated';
}

/**
 * How the credential is presented. TokenShield accepts a `cg-ak-` key as
 * either `Authorization: Bearer` or `x-api-key`, and clients in the wild use
 * both — so which one was used is part of the record.
 */
export type AuthScheme = 'bearer' | 'x-api-key' | 'x-management-key' | 'x-admin-key' | 'none';

/**
 * Which error shape came back. This is a finding in its own right: the gateway
 * answers with OpenAI's envelope on most of /v1, Anthropic's on /v1/messages*,
 * and a flat `{"error":"..."}` from a few handlers that predate apierror.
 */
export type ErrorEnvelope = 'openai' | 'anthropic' | 'flat' | 'none';

/** Named cause of an outcome — the whole point of the classifier. */
export type VerdictKind =
  | 'ok'
  | 'auth'
  | 'model-denied'
  /** The organization's settings: gateway off, model not allowed or disabled by an admin. */
  | 'org-policy'
  | 'no-credential'
  | 'budget'
  | 'ratelimit'
  | 'guardrail'
  | 'ip-blocked'
  | 'tool-policy'
  | 'not-found'
  | 'bad-request'
  | 'server-error'
  | 'transport-error'
  | 'unknown';

export interface Verdict {
  kind: VerdictKind;
  envelope: ErrorEnvelope;
  /** One plain sentence a human can act on. */
  detail: string;
  /** `error.code` / `error.type` as the gateway sent them, when present. */
  code?: string;
  type?: string;
  /** Set when this outcome matches a registered known landmine (Phase 7). */
  landmineId?: string;
  /** On a `guardrail` verdict: which guardrail, its type, and whether it blocked the request or the answer. */
  guardrailName?: string;
  guardrailType?: string;
  guardrailStage?: 'input' | 'output';
}

export interface BudgetScope {
  limit?: number;
  spend?: number;
  warning?: string;
  /** User scope only, and only when a manager grant exists: base + granted = limit. */
  base?: number;
  granted?: number;
  /** RFC 3339 time the soonest grant runs out. */
  grantExpires?: string;
}

/**
 * The budget scopes the gateway reports through response headers, in the
 * order it checks them. `org` is `X-Budget-*` — called `request` until
 * 2026-12-23, which was wrong: there is no per-request budget.
 */
export interface BudgetSnapshot {
  org?: BudgetScope;
  team?: BudgetScope;
  group?: BudgetScope;
  user?: BudgetScope;
  key?: BudgetScope;
}

/** Gateway-specific signal lifted out of the response headers. */
export interface GatewaySignal {
  requestId?: string;
  organizationId?: string;
  retryAfterSeconds?: number;
  shouldRetry?: string;
  guardrailMs?: number;
  mcpSessionId?: string;
  budget?: BudgetSnapshot;
  /** `X-Mcp-Tool-Calls` / `-Errors`: the gateway's own tool loop, on a non-streaming chat answer. */
  mcpToolCalls?: number;
  mcpToolErrors?: number;
  /** `X-TokenShield-*`: what grounded a retrieval answer. */
  vectorStores?: string[];
  retrievedChunks?: number;
  retrievalErrors?: number;
}

export interface ExchangeRequest {
  method: string;
  url: string;
  path: string;
  /** Already redacted — no raw secret ever enters an Exchange. */
  headers: Record<string, string>;
  body?: unknown;
  bodyText?: string;
}

export interface StreamChunk {
  /** Position in the stream, from 0. */
  seq: number;
  /** ms since the request started — when this frame arrived, not when it was sent. */
  t: number;
  /** The SSE `event:` field. Anthropic uses it; OpenAI does not. */
  event?: string;
  /** The `data:` payload verbatim. */
  raw: string;
  parsed?: unknown;
  /** The `[DONE]` sentinel. */
  done?: boolean;
  /**
   * Arrived without a terminating blank line — the stream was cut mid-frame.
   * A finding, not a parse failure to hide.
   */
  incomplete?: boolean;
  /** An SSE comment line (`: keep-alive`) rather than a data frame. */
  comment?: boolean;
}

export interface ExchangeResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body?: unknown;
  bodyText?: string;
  chunks?: StreamChunk[];
}

export interface Timings {
  startedAt: string;
  /** Time to first byte — resolves when response headers arrive. */
  ttfbMs: number;
  totalMs: number;
  guardrailMs?: number;
}

/**
 * Who sent a request. `raw` is the lab's own client. The `-sdk` modes are the
 * Node vendor packages (driven by the probe); the `-python` modes the official
 * Python packages (the engine's `pysdk.py`); `curl` and `go-openai` run as
 * command-line clients (`cliclients.py`); the rest are the Python frameworks
 * from our docs (`frameworks.py`). Only the engine sends anything but `raw` and
 * the two `-sdk` modes.
 */
export type ExchangeMode =
  | 'raw'
  | 'openai-sdk'
  | 'anthropic-sdk'
  | 'openai-python'
  | 'anthropic-python'
  | 'langchain'
  | 'curl'
  | 'requests'
  | 'langgraph'
  | 'llamaindex'
  | 'go-openai'
  | 'litellm'
  | 'crewai'
  | 'openai-agents';

export interface Exchange {
  id: string;
  /**
   * Which gateway this actually hit, stamped on every single record.
   * The most expensive class of past bug was "which target did that run go to?"
   */
  profileId: string;
  profileLabel: string;
  baseUrl: string;
  keyAlias: string | null;
  authScheme: AuthScheme;
  /** What signed the call. Set by the engine; absent when no credential was presented. */
  credential?: ExchangeCredential;
  surface: string;
  mode: ExchangeMode;
  request: ExchangeRequest;
  response?: ExchangeResponse;
  timings: Timings;
  gateway: GatewaySignal;
  verdict: Verdict;
  /** Set only when the request never reached a response (DNS, refused, timeout). */
  transportError?: string;
}

/**
 * The list-row view of an Exchange. Small enough to send hundreds of, and
 * shared by the backend's history endpoint and the UI's log table so the two
 * cannot drift.
 */
export interface ExchangeSummary {
  id: string;
  profileId: string;
  profileLabel: string;
  baseUrl: string;
  keyAlias: string | null;
  surface: string;
  mode: ExchangeMode;
  method: string;
  path: string;
  status: number | null;
  verdictKind: VerdictKind;
  envelope: ErrorEnvelope;
  totalMs: number;
  startedAt: string;
  /** `credential.kind` of the exchange, or null when none was presented. */
  credentialKind?: ExchangeCredential['kind'] | null;
}

/** One entry from `GET /v1/models`, as the gateway defines it. */
export interface ModelInfo {
  id: string;
  object: string;
  owned_by: string;
  display_name?: string;
  anthropic_family_tier?: string;
}

export interface ModelListResponse {
  object: string;
  data: ModelInfo[];
}

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'skip';

export interface PreflightCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  /** Links the check to the Exchange that produced it, for the inspector. */
  exchangeId?: string;
  latencyMs?: number;
}

export interface PreflightResult {
  profile: Profile;
  keyAlias: string | null;
  authScheme: AuthScheme;
  startedAt: string;
  durationMs: number;
  ok: boolean;
  checks: PreflightCheck[];
  models: ModelInfo[];
  metrics?: unknown;
  /** MCP entitlement, when a key was supplied and the endpoint answered. */
  mcp?: unknown;
  exchanges: Exchange[];
}
