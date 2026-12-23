/**
 * The limits a key can carry, and how the lab checks each one.
 *
 * Every limit here is a *refusal* the gateway should produce. What the lab
 * checks is not only "was it refused" but "was it refused with the right status
 * and code", because a client can only act on a refusal it can tell apart from
 * the others: a spend cap and a rate limit both arrive as 429.
 *
 * The text in GATES is shown to the user as is, so it stays plain. Anything that
 * explains *why* the gateway behaves the way it does lives in the comments.
 *
 * Several limits cannot be seen on a shared key: a $100 budget will not run out
 * during a test, and a key whose IP allow list already includes this machine
 * never refuses it. Those need a short-lived test key with the limit set, which
 * is why the Governance page can create one (it writes a real key, so the page
 * puts it last and says so).
 */

import type { VerdictKind } from './types.js';

/**
 * How the page tests a limit.
 *
 * - `probe-models` - POST /v1/tokens/count once per model in
 *   CROSS_PROVIDER_PROBES. It generates nothing, so it is free however it lands.
 * - `burst` - GET /v1/models repeatedly until refused. That route runs the whole
 *   /v1 middleware chain (IP allow list, rate limiter, binding) but calls no
 *   provider, so the burst is free.
 * - `list-models` - one GET /v1/models. Free, and enough for any check that
 *   runs on every /v1 route.
 * - `chat` - one chat completion with `max_tokens: 1`. Free when the limit
 *   refuses it; a fraction of a cent when it does not.
 */
export type GateCheck = 'probe-models' | 'burst' | 'list-models' | 'chat';

export interface Gate {
  id: string;
  /** The limit's name, in the words a TokenShield admin would use. */
  label: string;
  /** What the limit does. One or two plain sentences. */
  what: string;
  /** What the lab sends when you press Try it. */
  sends: string;
  /** A correct refusal: its HTTP status and error code. */
  expectedStatus: number;
  expectedCode: string;
  /** Other codes that are the same refusal under another name. */
  alsoAccepted?: readonly string[];
  /** Anything else about a correct refusal worth knowing (headers, message). */
  expectedNote?: string;
  /** The verdict the lab's classifier gives a correct refusal. */
  expects: VerdictKind;
  /** What the selected key must have set up for the refusal to appear at all. */
  needs: string;
  check: GateCheck;
  /** Whether Try it can reach a provider and spend real tokens. */
  spends: boolean;
  /** A side effect on other users of the same key. */
  caution?: string;
}

export const GATES: readonly Gate[] = [
  {
    id: 'allowed-models',
    label: 'Allowed models',
    what: 'A key can be limited to a list of models. Any other model is refused before it reaches a provider.',
    sends:
      'A token-count request (POST /v1/tokens/count) for each of 8 well-known models from different providers. Counting tokens generates nothing, so this is free.',
    // internal/proxy/handler.go:382, permission_error envelope.
    expectedStatus: 403,
    expectedCode: 'model_not_allowed_for_key',
    expectedNote:
      'A 404 model_not_found is not this limit: it means the gateway does not know that model at all.',
    expects: 'model-denied',
    needs:
      'A key with an allowed-models list. A key that may use every model has nothing to refuse.',
    check: 'probe-models',
    spends: false,
  },
  {
    id: 'provider-binding',
    label: 'Provider access',
    what: 'A key only reaches the providers it has been given. A model on any other provider is refused.',
    sends:
      'The same free token-count requests as Allowed models. Which refusal comes back depends on how the key is set up.',
    // no_credential_for_provider: internal/proxy/handler.go:641 (and the
    // responses twin). provider_budget_missing comes from the binding
    // middleware (internal/binding/middleware.go:31) when the key has no budget
    // line for the provider - the same refusal under another name.
    expectedStatus: 403,
    expectedCode: 'no_credential_for_provider',
    alsoAccepted: ['provider_budget_missing'],
    expectedNote:
      'provider_budget_missing is the same refusal when the key has no budget for that provider.',
    expects: 'no-credential',
    needs: 'A key set up for some providers but not all.',
    check: 'probe-models',
    spends: false,
  },
  {
    id: 'rate-limit',
    label: 'Requests per minute',
    what: 'Caps how many requests a key, or the whole organization, can send in a minute.',
    sends:
      'Up to 80 model-list requests (GET /v1/models) as fast as possible, stopping at the first refusal. No provider is called, so this is free.',
    // internal/ratelimit/middleware.go:115-121: a FLAT body
    // {"error":"rate limit exceeded","retry_after_seconds":N} plus Retry-After.
    // There is no default limit. Measured 2026-08-28: 100 requests in 297 ms
    // all returned 200. DEFAULT_RATE_LIMIT_RPM (documented as 60) is parsed
    // into config and never read; the /v1 limiter is NewLimiter(0)
    // (cmd/gateway/main.go:728) and resolveLimit returns 0, meaning unlimited,
    // unless the key or the org has its own value.
    expectedStatus: 429,
    expectedCode: 'rate limit exceeded',
    expectedNote: 'Comes with a Retry-After header saying how many seconds to wait.',
    expects: 'ratelimit',
    needs:
      'A per-minute limit set on the key or the organization. With none set the gateway does not limit at all, and all 80 requests succeed.',
    check: 'burst',
    spends: false,
    caution:
      'A refusal uses up this key’s minute: anything else using the same key is refused too until the minute is over.',
  },
  {
    id: 'ip-allowlist',
    label: 'IP allow list',
    what: 'Limits a key to named IP addresses or ranges. Calls from anywhere else are refused.',
    sends: 'One model-list request (GET /v1/models). Free.',
    // internal/ipallow/middleware.go:22 and :168, a flat
    // {"error":"ip_not_allowed","message":...}. It runs on the whole /v1 group
    // (cmd/gateway/main.go:719), so the model list is enough to trip it.
    expectedStatus: 403,
    expectedCode: 'ip_not_allowed',
    expects: 'ip-blocked',
    needs:
      'A key whose IP allow list leaves out this computer’s address. A test key made below with 203.0.113.0/24 (a range reserved for examples) does.',
    check: 'list-models',
    spends: false,
  },
  {
    id: 'key-budget',
    label: 'Key budget',
    what: 'Stops a key once its spend for the period reaches its budget.',
    sends:
      'One short chat request (at most 1 output token) to the model you pick. The reply’s headers show the key’s spend and budget.',
    // internal/budget/middleware.go:586-595: 429, type insufficient_quota,
    // code key_budget_exceeded, x-should-retry: false. The spend headers are
    // X-Key-Budget-Spend / -Limit on every answer while the key has a budget.
    expectedStatus: 429,
    expectedCode: 'key_budget_exceeded',
    expectedNote: 'Error type insufficient_quota, and x-should-retry: false.',
    expects: 'budget',
    needs:
      'A key whose budget is used up, or nearly. A test key made below with a $0.02 daily budget runs out after a few tries.',
    check: 'chat',
    spends: true,
  },
  {
    id: 'guardrail',
    label: 'Content guardrails',
    what: 'Blocks requests whose text matches the organization’s content rules, such as personal data, before any provider is called.',
    sends:
      'One chat request with the text you enter. If no rule blocks it, it reaches the provider (at most 1 output token).',
    // internal/guardrail/middleware.go:131-138: a 400 with a FLAT body - error
    // guardrail_violation, message, guardrailName, guardrailType, violations.
    // Since 2026-12-13 the message names the guardrail and what it found
    // (block_message.go). Measured 2026-08-27 the test org had no rule:
    // x-tokenshield-guardrail-ms was 0, the middleware ran with nothing to apply.
    expectedStatus: 400,
    expectedCode: 'guardrail_violation',
    expectedNote: 'The message names the guardrail and what it found.',
    expects: 'guardrail',
    needs:
      'A guardrail rule on the organization that matches the text, for example a personal-data rule for US social security numbers.',
    check: 'chat',
    spends: true,
  },
];

export function gateById(id: string): Gate | undefined {
  return GATES.find((g) => g.id === id);
}

/**
 * Model ids worth trying when hunting for one this key may not use.
 *
 * The distinction that matters: a model the gateway has never heard of returns
 * **404 model_not_found**, while a model it routes but this key may not use
 * returns **403 model_not_allowed_for_key**. Only the second exercises the
 * limit, so the page tries a spread of plausible ids from other providers and
 * reports what each produced.
 */
export const CROSS_PROVIDER_PROBES: readonly string[] = [
  'gpt-4o',
  'gpt-4o-mini',
  'azure-gpt-4o',
  'gemini-2.0-flash',
  'gemini-embedding-001',
  'vertex-gemini-2.0-flash',
  'claude-sonnet-4',
  'text-embedding-3-small',
];
