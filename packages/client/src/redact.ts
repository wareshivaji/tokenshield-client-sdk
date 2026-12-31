/**
 * Secret hygiene.
 *
 * A raw `cg-ak-` / `cg-mk-` value must never leave the backend's memory: not
 * into an Exchange, not into a log line, not into an exported report, and never
 * into the browser. Every path out goes through here.
 *
 * The sibling Python suite keeps ~14 live keys in plaintext in a committed
 * RUNBOOK. This repo does not repeat that.
 */

/** Headers whose value is a credential. Compared case-insensitively. */
const SECRET_HEADERS = new Set([
  'authorization',
  'x-api-key',
  'x-management-key',
  'x-admin-key',
  'x-goog-api-key',
  'api-key',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  // Other gateways' own key headers (docs/GATEWAYS.md): Portkey, its legacy
  // virtual key, its config (which can carry provider keys), and Bifrost's
  // virtual key. `engine/redact.py` lists the same.
  'x-portkey-api-key',
  'x-portkey-virtual-key',
  'x-portkey-config',
  'x-bf-vk',
]);

/** Any header starting with this prefix carries a per-server MCP credential. */
const SECRET_HEADER_PREFIX = 'x-mcp-';

/**
 * Workload identity tokens, by the prefix that names their kind. The prefix
 * says which cloud signed in, not who, so it is kept whole — the first-ten rule
 * would cut `ts-azure-v1.` mid-word and keep part of the audience.
 */
const WORKLOAD_TOKEN_PREFIXES = ['ts-aws-v1.', 'ts-azure-v1.'] as const;

/**
 * `cg-ak-abcd…wxyz` — enough to recognise which key was used, not enough to
 * use it. Short values collapse entirely rather than leaking a usable fragment.
 *
 * A workload identity token keeps its kind prefix (`ts-aws-v1.…wxyz`) and a
 * JWT keeps only `eyJ` (`eyJ…wxyz`): their first ten characters are an
 * audience or a JWT header, which say nothing useful. Byte-identical to the
 * engine's `mask_secret`.
 */
export function maskSecret(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  const s = String(raw).trim();
  if (s.length === 0) return '';
  if (s.length <= 12) return '*'.repeat(s.length);
  for (const prefix of WORKLOAD_TOKEN_PREFIXES) {
    if (s.startsWith(prefix)) return `${prefix}…${s.slice(-4)}`;
  }
  if (s.startsWith('eyJ') && s.split('.').length === 3) return `eyJ…${s.slice(-4)}`;
  return `${s.slice(0, 10)}…${s.slice(-4)}`;
}

/** Masks the credential inside an `Authorization: Bearer <secret>` value. */
function maskHeaderValue(name: string, value: string): string {
  const lower = name.toLowerCase();
  if (!isSecretHeader(lower)) return value;

  const bearer = /^(Bearer|Basic|Token)\s+(.+)$/i.exec(value);
  if (bearer && bearer[1] !== undefined && bearer[2] !== undefined) {
    return `${bearer[1]} ${maskSecret(bearer[2])}`;
  }
  return maskSecret(value);
}

export function isSecretHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return SECRET_HEADERS.has(lower) || lower.startsWith(SECRET_HEADER_PREFIX);
}

/** Returns a copy with every credential header masked. Never mutates input. */
export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    out[name] = maskHeaderValue(name, value ?? '');
  }
  return out;
}

/**
 * Keys whose **string** values are credentials wherever they appear in a
 * request body.
 *
 * This exists because of MCP. OpenAI's `type: 'mcp'` tool block carries a
 * `headers` object aimed at a third-party server — client-supplied credential
 * material sitting in the request *body*, where `redactHeaders` never looks.
 * Before this, such a value was recorded verbatim and then shown in the
 * exchange log, in `copy as curl`, and in exported reports.
 */
const SECRET_BODY_KEYS = new Set([
  'authorization',
  'api_key',
  'apikey',
  'access_token',
  'refresh_token',
  'client_secret',
  'secret',
  'password',
  'passwd',
  'bearer_token',
  'private_key',
  'token',
]);

/**
 * Mask a credential found in a request **body**.
 *
 * Deliberately harsher than `maskSecret`. That one preserves the first ten
 * characters so you can tell *which* gateway key was used, which is safe only
 * because `cg-ak-`/`cg-mk-` keys carry a public prefix there. An arbitrary
 * third-party credential has no such prefix, so keeping ten characters of it is
 * simply disclosure — a 14-character password came out as `hunter2hun…ter2`,
 * which is the whole thing. Found by the test below, not by inspection.
 *
 * So: reveal nothing of the secret. The auth scheme word is kept, because
 * `Bearer` vs `Basic` is a real debugging signal and is not itself secret. The
 * asterisk run is a **fixed** width rather than the value's length, so a short
 * credential does not disclose how short it is — and it makes the invariant one
 * sentence: a masked body credential is always `[scheme ]************`.
 * Identifying the gateway key is not lost — the exchange records `keyAlias`
 * separately.
 */
function maskBodySecret(raw: string): string {
  const s = raw.trim();
  if (s.length === 0) return '';
  const scheme = /^(Bearer|Basic|Token|ApiKey)\s+(.*)$/i.exec(s);
  const rest = scheme?.[2] ?? s;
  const prefix = scheme?.[1] !== undefined ? `${scheme[1]} ` : '';
  return rest.length === 0 ? prefix.trim() : `${prefix}${'*'.repeat(12)}`;
}

/** True for a body key whose string value should never be recorded. */
export function isSecretBodyKey(name: string): boolean {
  const lower = name.toLowerCase();
  return isSecretHeader(lower) || SECRET_BODY_KEYS.has(lower);
}

/**
 * Returns a deep copy of a request body with credential-bearing values masked.
 * Never mutates the input — the body that goes on the wire must stay intact, or
 * the lab would be testing a request it did not send.
 *
 * Only **string** values are masked. A JSON Schema can legitimately have a
 * property named `token`, and its value there is an object describing a field
 * rather than a credential; masking it would corrupt the recorded schema for no
 * safety gain. So an object under a secret-looking key is recursed into, not
 * flattened. The residual over-redaction — a string example value under a key
 * called `token` — is the right way to be wrong.
 */
export function redactBody(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => redactBody(v));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = typeof v === 'string' && isSecretBodyKey(key) ? maskBodySecret(v) : redactBody(v);
    }
    return out;
  }
  return value;
}

/**
 * Which credential-bearing headers arrived somewhere, and whether any carries a
 * **CloudGov gateway key**.
 *
 * Built for the lab's own MCP server, to answer the leak LiteLLM's
 * troubleshooting guide warns about: a proxy forwarding its own API key to a
 * third-party MCP server instead of a scoped token. Any `cg-ak-`/`cg-mk-` value
 * reaching a third party is wrong regardless of which key it is, so this checks
 * the **shape** rather than comparing against a known secret — that way it
 * catches a key the lab has never seen.
 *
 * Returns names and a verdict, never a value. Reporting "a gateway key arrived,
 * in the authorization header" is fully actionable; handing back the key is not
 * a requirement of saying so.
 */
export function summariseCredentialExposure(headers: Record<string, string>): {
  credentialHeaders: string[];
  gatewayKeyLeaked: boolean;
  leakedVia: string[];
} {
  const credentialHeaders: string[] = [];
  const leakedVia: string[] = [];

  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (isSecretHeader(lower)) credentialHeaders.push(lower);
    // A workload identity token counts too: the gateway promises it is never
    // forwarded upstream, and this is where that is checked.
    if (/cg-(ak|mk)-|ts-(aws|azure)-v1\./.test(value ?? '')) leakedVia.push(lower);
  }

  return {
    credentialHeaders: [...new Set(credentialHeaders)].sort(),
    gatewayKeyLeaked: leakedVia.length > 0,
    leakedVia: [...new Set(leakedVia)].sort(),
  };
}

/**
 * Last line of defence: strips any known secret that leaked into free text
 * (an echoed request body, a provider error quoting the header, a stack trace).
 * Then any workload identity token or JWT by shape, known or not: a signed AWS
 * proof is a live credential for fifteen minutes.
 */
export function scrubText(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret.length < 8) continue;
    out = out.split(secret).join(maskSecret(secret));
  }
  return maskTokenShapes(out);
}

/**
 * A workload identity token or a JWT, anywhere in free text. The JWT branch
 * wants `eyJ` on the first TWO segments (a JSON header and a JSON payload), so
 * ordinary base64 that happens to start `eyJ` is left alone.
 */
const TOKEN_SHAPE =
  /ts-(?:aws|azure)-v1\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+|eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

/** Masks every workload identity token and JWT in a string, by shape. */
export function maskTokenShapes(text: string): string {
  return text.replace(TOKEN_SHAPE, (match) => maskSecret(match));
}
