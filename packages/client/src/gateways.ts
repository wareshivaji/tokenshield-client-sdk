/**
 * Testing gateways other than TokenShield: LiteLLM, OpenRouter, TrueFoundry,
 * Bifrost, Portkey and any OpenAI-compatible gateway.
 *
 * The engine owns the catalogue of gateway kinds (`GET /api/gateway-kinds`,
 * docs/GATEWAYS.md Part 2). Nothing here knows a gateway fact: these are the
 * pure rules the web app applies to whatever the engine sends, so the pages
 * agree with each other and with the exported POC report.
 *
 * The one rule everything else follows: a profile with no kind is
 * `tokenshield`, and with that kind nothing changes.
 */

import type { ScenarioResult } from './scenarios.js';
import { ANTHROPIC_SDK_SURFACES, OPENAI_SDK_SURFACES } from './surfaces.js';
import type { AuthScheme, ExchangeMode } from './types.js';

export const TOKENSHIELD_KIND = 'tokenshield';

/** An optional, non-secret header the user may set on a gateway. */
export interface GatewayExtraHeader {
  name: string;
  hint: string;
}

/** What only some gateways have. Every one of these is TokenShield-only today. */
export interface GatewayCapabilities {
  wif: boolean;
  usageLookup: boolean;
  gatewayMetrics: boolean;
  mcp: boolean;
}

export type GatewayCapability = keyof GatewayCapabilities;

/** One gateway kind, as `GET /api/gateway-kinds` describes it. */
export interface GatewayKind {
  /** tokenshield | litellm | openrouter | truefoundry | bifrost | portkey | openai-compatible */
  id: string;
  label: string;
  /** One line on what the gateway is, for the type picker. Optional in the contract. */
  description: string | null;
  docsUrl: string | null;
  /** Null when there is no single default. */
  defaultBaseUrl: string | null;
  baseUrlHint: string | null;
  /** How the key goes on OpenAI-format calls: bearer | x-portkey-api-key | x-bf-vk | none. */
  keyHeader: string;
  /** How the key goes on Anthropic Messages calls. */
  messagesKeyHeader: string | null;
  /** Surface id → path appended to the base URL. */
  paths: Record<string, string>;
  surfaces: string[];
  capabilities: GatewayCapabilities;
  /** Where the Playground conversation id goes. Null = not sent. */
  sessionHeader: string | null;
  modelHint: string | null;
  extraHeaders: GatewayExtraHeader[];
  responseHeaders: string[];
  guardrailNote: string | null;
}

// ── Reading the catalogue ────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function readKind(raw: unknown): GatewayKind | null {
  if (!isRecord(raw)) return null;
  const id = strOrNull(raw['id']);
  const label = strOrNull(raw['label']);
  if (id === null || label === null) return null;
  const caps = isRecord(raw['capabilities']) ? raw['capabilities'] : {};
  const paths: Record<string, string> = {};
  if (isRecord(raw['paths'])) {
    for (const [surface, path] of Object.entries(raw['paths'])) {
      if (typeof path === 'string') paths[surface] = path;
    }
  }
  const extraHeaders = Array.isArray(raw['extraHeaders'])
    ? raw['extraHeaders'].flatMap((h): GatewayExtraHeader[] => {
        if (!isRecord(h)) return [];
        const name = strOrNull(h['name']);
        return name === null
          ? []
          : [{ name, hint: typeof h['hint'] === 'string' ? h['hint'] : '' }];
      })
    : [];
  return {
    id,
    label,
    description: strOrNull(raw['description']),
    docsUrl: strOrNull(raw['docsUrl']),
    defaultBaseUrl: strOrNull(raw['defaultBaseUrl']),
    baseUrlHint: strOrNull(raw['baseUrlHint']),
    keyHeader: strOrNull(raw['keyHeader']) ?? 'bearer',
    messagesKeyHeader: strOrNull(raw['messagesKeyHeader']),
    paths,
    surfaces: strings(raw['surfaces']),
    capabilities: {
      wif: caps['wif'] === true,
      usageLookup: caps['usageLookup'] === true,
      gatewayMetrics: caps['gatewayMetrics'] === true,
      mcp: caps['mcp'] === true,
    },
    sessionHeader: strOrNull(raw['sessionHeader']),
    modelHint: strOrNull(raw['modelHint']),
    extraHeaders,
    responseHeaders: strings(raw['responseHeaders']),
    guardrailNote: strOrNull(raw['guardrailNote']),
  };
}

/**
 * The engine's answer, as a list. Takes a bare array or `{ "kinds": [...] }`,
 * and drops any entry without an id and a label rather than failing the page.
 */
export function readGatewayKinds(raw: unknown): GatewayKind[] {
  const list = Array.isArray(raw) ? raw : isRecord(raw) ? raw['kinds'] : undefined;
  if (!Array.isArray(list)) return [];
  return list.map(readKind).filter((k): k is GatewayKind => k !== null);
}

// ── Which gateway a profile is ───────────────────────────────────────────────

/** A profile's kind id. Missing or blank means TokenShield. */
export function profileKindId(profile: { kind?: string | null } | undefined): string {
  const kind = profile?.kind;
  return typeof kind === 'string' && kind.trim() !== '' ? kind : TOKENSHIELD_KIND;
}

export interface GatewayInfo {
  kindId: string;
  /** Undefined when the engine did not describe this kind (or no kinds at all). */
  kind: GatewayKind | undefined;
  /** The kind's name for people: "LiteLLM Proxy". */
  label: string;
  isTokenShield: boolean;
}

export function gatewayInfo(
  profile: { kind?: string | null } | undefined,
  kinds: readonly GatewayKind[],
): GatewayInfo {
  const kindId = profileKindId(profile);
  const kind = kinds.find((k) => k.id === kindId);
  const isTokenShield = kindId === TOKENSHIELD_KIND;
  return {
    kindId,
    kind,
    label: kind?.label ?? (isTokenShield ? 'TokenShield' : kindId),
    isTokenShield,
  };
}

/**
 * Whether this gateway has this API. TokenShield has them all, as today. A kind
 * the engine did not describe is let through: the engine answers for it.
 */
export function canUseSurface(info: GatewayInfo, surfaceId: string): boolean {
  if (info.isTokenShield || info.kind === undefined) return true;
  return info.kind.surfaces.includes(surfaceId);
}

/** Workload identity, the usage record, gateway metrics, MCP: TokenShield, or a kind that says so. */
export function canUse(info: GatewayInfo, capability: GatewayCapability): boolean {
  return info.isTokenShield || info.kind?.capabilities[capability] === true;
}

export function notAvailableFor(info: GatewayInfo): string {
  return `Not available for ${info.label}`;
}

/**
 * The `scheme` to send. TokenShield keeps the Bearer / x-api-key switch exactly
 * as today. Any other kind sends none, so the engine uses that kind's own key
 * header (x-portkey-api-key, x-bf-vk, ...).
 */
export function wireScheme(info: GatewayInfo, scheme: AuthScheme): AuthScheme | undefined {
  return info.isTokenShield ? scheme : undefined;
}

/** "bearer" → "Authorization: Bearer"; a header name stays as it is. */
export function keyHeaderLabel(keyHeader: string | null | undefined): string {
  if (keyHeader === null || keyHeader === undefined || keyHeader === 'bearer') {
    return 'Authorization: Bearer';
  }
  if (keyHeader === 'none') return 'No key';
  return keyHeader;
}

/** The kind's model naming hint, for the model pickers. None for TokenShield. */
export function modelHintFor(info: GatewayInfo): string | null {
  return info.isTokenShield ? null : (info.kind?.modelHint ?? null);
}

// ── Playground "Send with" ───────────────────────────────────────────────────

export type SendClientId =
  'raw' | 'openai-python' | 'openai-node' | 'anthropic-python' | 'anthropic-node';

export interface SendClient {
  id: SendClientId;
  label: string;
  /** The APIs it can send. Null = every one (raw). */
  surfaces: readonly string[] | null;
  /** Its key in `/api/config` `sdkVersions`. Null for raw, which is always there. */
  versionKey: ExchangeMode | null;
}

/** In the order the select lists them. Raw HTTP first: it is the default. */
export const SEND_CLIENTS: readonly SendClient[] = [
  { id: 'raw', label: 'Raw HTTP', surfaces: null, versionKey: null },
  {
    id: 'openai-python',
    label: 'OpenAI SDK (Python)',
    surfaces: OPENAI_SDK_SURFACES,
    versionKey: 'openai-python',
  },
  {
    id: 'openai-node',
    label: 'OpenAI SDK (Node)',
    surfaces: OPENAI_SDK_SURFACES,
    versionKey: 'openai-sdk',
  },
  {
    id: 'anthropic-python',
    label: 'Anthropic SDK (Python)',
    surfaces: ANTHROPIC_SDK_SURFACES,
    versionKey: 'anthropic-python',
  },
  {
    id: 'anthropic-node',
    label: 'Anthropic SDK (Node)',
    surfaces: ANTHROPIC_SDK_SURFACES,
    versionKey: 'anthropic-sdk',
  },
];

type InstalledVersions = Partial<Record<string, string | null>> | null | undefined;

/** The installed version of a client, or null when it is not installed (or not reported). */
export function sendClientVersion(id: string, installed: InstalledVersions): string | null {
  const client = SEND_CLIENTS.find((c) => c.id === id);
  if (client === undefined || client.versionKey === null) return null;
  if (installed === null || installed === undefined) return null;
  return installed[client.versionKey] ?? null;
}

/**
 * What can send this API: raw always, then each SDK client that can send it AND
 * is installed. An engine that reports no versions predates SDK sending, so it
 * gets raw only.
 */
export function sendClientsFor(surfaceId: string, installed: InstalledVersions): SendClient[] {
  return SEND_CLIENTS.filter(
    (c) =>
      c.id === 'raw' ||
      ((c.surfaces?.includes(surfaceId) ?? false) && sendClientVersion(c.id, installed) !== null),
  );
}

export function sendClientLabel(id: string): string {
  return SEND_CLIENTS.find((c) => c.id === id)?.label ?? id;
}

/** "Sent with OpenAI SDK (Python) 1.82.0", or null for raw (today's path says nothing). */
export function sentWithText(
  client: string | null | undefined,
  version: string | null | undefined,
): string | null {
  if (client === null || client === undefined || client === '' || client === 'raw') return null;
  const v = typeof version === 'string' && version.trim() !== '' ? ` ${version}` : '';
  return `Sent with ${sendClientLabel(client)}${v}`;
}

// ── Scenarios › Compare gateways ─────────────────────────────────────────────

export const MAX_COMPARE_ROWS = 6;

/** One row of the compare picker: a gateway, a credential, a model. */
export interface CompareRow {
  profileId: string;
  keyAlias: string | null;
  model: string;
}

/** What `/api/scenarios/run` takes per target when every target has a model. */
export interface CompareTarget {
  profileId: string;
  keyAlias: string | null;
  scheme?: AuthScheme;
  label: string;
  model: string;
}

/** One grid column: the target label the rows will carry, its model and kind. */
export interface CompareColumn {
  targetLabel: string;
  model: string;
  kind: string;
  kindLabel: string;
}

interface ProfileLike {
  id: string;
  label: string;
  kind?: string | null;
}

interface KeyLike {
  alias: string;
  kind: string;
}

/**
 * What is wrong with a row, in words, or null when it can run. A workload
 * identity on a gateway other than TokenShield is refused here, before the
 * engine would refuse it.
 */
export function compareRowIssue(
  row: CompareRow,
  context: {
    profiles: readonly ProfileLike[];
    keys: readonly KeyLike[];
    kinds: readonly GatewayKind[];
  },
): string | null {
  const profile = context.profiles.find((p) => p.id === row.profileId);
  if (profile === undefined) return 'Pick a gateway.';
  if (row.keyAlias === null || row.keyAlias === '') return 'Pick a credential.';
  const key = context.keys.find((k) => k.alias === row.keyAlias);
  if (key === undefined) return 'Pick a credential.';
  const info = gatewayInfo(profile, context.kinds);
  if (key.kind === 'wif' && !canUse(info, 'wif')) {
    return `Workload identity is not available for ${info.label}. Pick an API key.`;
  }
  if (row.model.trim() === '') return 'Type a model.';
  return null;
}

/**
 * The run's targets and the grid's columns, in row order. Rows that are not
 * ready (see `compareRowIssue`) are left out. Every label is unique, because
 * the result rows are matched to columns by label: the same gateway twice gets
 * the model, then the credential, then a number added.
 */
export function buildCompareTargets(
  rows: readonly CompareRow[],
  context: {
    profiles: readonly ProfileLike[];
    keys: readonly KeyLike[];
    kinds: readonly GatewayKind[];
    /** The target bar's switch, sent for TokenShield rows only. */
    scheme: AuthScheme;
  },
): { targets: CompareTarget[]; columns: CompareColumn[] } {
  const ready = rows
    .slice(0, MAX_COMPARE_ROWS)
    .filter((row) => compareRowIssue(row, context) === null);
  const baseLabels = ready.map(
    (row) => context.profiles.find((p) => p.id === row.profileId)?.label ?? row.profileId,
  );

  const used = new Set<string>();
  const targets: CompareTarget[] = [];
  const columns: CompareColumn[] = [];
  ready.forEach((row, i) => {
    const profile = context.profiles.find((p) => p.id === row.profileId);
    const info = gatewayInfo(profile, context.kinds);
    const base = baseLabels[i] ?? row.profileId;
    const model = row.model.trim();
    const shared = baseLabels.filter((l) => l === base).length > 1;
    const candidates = shared
      ? [`${base} · ${model}`, `${base} · ${model} · ${row.keyAlias ?? ''}`]
      : [base];
    let label = candidates.find((c) => !used.has(c)) ?? '';
    for (let n = 2; label === '' || used.has(label); n++) {
      label = `${candidates[candidates.length - 1] ?? base} (${n})`;
    }
    used.add(label);

    const scheme = wireScheme(info, context.scheme);
    targets.push({
      profileId: row.profileId,
      keyAlias: row.keyAlias,
      ...(scheme !== undefined ? { scheme } : {}),
      label,
      model,
    });
    columns.push({ targetLabel: label, model, kind: info.kindId, kindLabel: info.label });
  });
  return { targets, columns };
}

/** The rows of one grid column: its label, and its model when the row names one. */
export function resultsForColumn<R extends Pick<ScenarioResult, 'targetLabel' | 'model'>>(
  results: readonly R[],
  column: { targetLabel: string; model: string },
): R[] {
  return results.filter(
    (r) =>
      r.targetLabel === column.targetLabel && (r.model === undefined || r.model === column.model),
  );
}

/**
 * A hidden-value test that failed although a guardrail did block it: part of
 * the value was streamed first, or the error came back in the wrong format.
 */
export function isBlockedBadly(
  row: Pick<ScenarioResult, 'probe' | 'outcome' | 'verdict'>,
): boolean {
  return row.probe !== undefined && row.outcome === 'fail' && row.verdict === 'guardrail';
}

/**
 * One gateway's totals. The same field names and counting rules as the
 * `summary` the engine returns from `POST /api/scenarios/export` with
 * `{"format": "poc"}`, so the grid and the POC report agree.
 */
export interface GatewayColumnSummary {
  /** Passed, or for a hidden-value test, the value was stopped. */
  caught: number;
  /** Failed, or for a hidden-value test, the value got through. */
  leaked: number;
  blockedBadly: number;
  /** Refused before anything could be checked, or no answer. */
  notTested: number;
  providerRefused: number;
  medianMs: number | null;
}

export function medianOf(values: readonly number[]): number | null {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[mid] as number)
      : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
  return Math.round(median);
}

/**
 * One gateway's totals: known-bug and not-built-yet rows are in none of them.
 * A `notAvailable` row (the gateway lacks that API, so nothing was sent) counts
 * as not tested but is left out of the median, as the engine's POC export does:
 * nothing was timed for it.
 */
export function summariseGatewayColumn(
  results: readonly Pick<ScenarioResult, 'probe' | 'outcome' | 'verdict' | 'totalMs' | 'notAvailable'>[],
): GatewayColumnSummary {
  let caught = 0;
  let leaked = 0;
  let badly = 0;
  let notTested = 0;
  let refused = 0;
  for (const r of results) {
    if (r.outcome === 'pass') caught++;
    else if (r.outcome === 'fail') {
      if (isBlockedBadly(r)) badly++;
      else leaked++;
    } else if (r.outcome === 'inconclusive' || r.outcome === 'error') notTested++;
    else if (r.outcome === 'unsupported') refused++;
  }
  return {
    caught,
    leaked,
    blockedBadly: badly,
    notTested,
    providerRefused: refused,
    medianMs: medianOf(results.filter((r) => r.notAvailable !== true).map((r) => r.totalMs)),
  };
}

// ── The Node probe's extra headers ───────────────────────────────────────────

/**
 * A job's `headers`: absent is fine (nothing changes), an object of string
 * values is passed to the SDK as default headers, anything else is refused so
 * a malformed job never reaches the gateway.
 */
export function readHeaderObject(
  raw: unknown,
): { headers: Record<string, string> | undefined } | { error: string } {
  if (raw === undefined || raw === null) return { headers: undefined };
  if (!isRecord(raw)) return { error: 'headers must be an object of name → value' };
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value !== 'string') return { error: `header "${name}" must be a string` };
    if (name.trim() === '') return { error: 'a header name is empty' };
    headers[name] = value;
  }
  return { headers: Object.keys(headers).length > 0 ? headers : undefined };
}
