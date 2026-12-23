import { CROSS_PROVIDER_PROBES, GATES, gateById } from '../dist/index.js';
import { createSuite } from './_harness.mjs';

const { check, truthy, done } = createSuite('governance cards');

// ── Shape ────────────────────────────────────────────────────────────────────

check('ids are unique', new Set(GATES.map((g) => g.id)).size, GATES.length);
check(
  'the six limits, in page order',
  GATES.map((g) => g.id),
  ['allowed-models', 'provider-binding', 'rate-limit', 'ip-allowlist', 'key-budget', 'guardrail'],
);

const CHECKS = new Set(['probe-models', 'burst', 'list-models', 'chat']);
for (const g of GATES) {
  truthy(`${g.id}: has a plain what / sends / needs`, g.what && g.sends && g.needs);
  truthy(`${g.id}: says how the page tests it`, CHECKS.has(g.check));
  truthy(`${g.id}: names a refusal status and code`, g.expectedStatus >= 400 && g.expectedCode);
  // Only a chat request can reach a provider; every other check is free.
  check(`${g.id}: spends exactly when it sends a chat request`, g.spends, g.check === 'chat');
}

// ── The refusals the gateway actually sends ──────────────────────────────────
//
// Read from cloudgov-ai-gateway on 2026-12-23: handler.go:382, handler.go:641,
// ratelimit/middleware.go:118, ipallow/middleware.go:168,
// budget/middleware.go:595, guardrail/middleware.go:132.

const EXPECTED = {
  'allowed-models': [403, 'model_not_allowed_for_key', 'model-denied'],
  'provider-binding': [403, 'no_credential_for_provider', 'no-credential'],
  'rate-limit': [429, 'rate limit exceeded', 'ratelimit'],
  'ip-allowlist': [403, 'ip_not_allowed', 'ip-blocked'],
  'key-budget': [429, 'key_budget_exceeded', 'budget'],
  guardrail: [400, 'guardrail_violation', 'guardrail'],
};
for (const [id, [status, code, verdict]] of Object.entries(EXPECTED)) {
  const g = gateById(id);
  check(
    `${id}: refusal`,
    [g?.expectedStatus, g?.expectedCode, g?.expects],
    [status, code, verdict],
  );
}
check(
  'provider access also accepts the binding middleware’s name for the same refusal',
  gateById('provider-binding')?.alsoAccepted,
  ['provider_budget_missing'],
);

// ── Plain words ──────────────────────────────────────────────────────────────
//
// The card text is shown as is. Internal notes (measurements, file names,
// markdown) belong in the comments of governance.ts, not on the page.

const INTERNAL = /measured|\*\*|`|\.go\b|todo|see below|resolveLimit|NewLimiter/i;
for (const g of GATES) {
  const shown = [g.label, g.what, g.sends, g.needs, g.expectedNote ?? '', g.caution ?? ''];
  check(
    `${g.id}: no internal notes in the card text`,
    shown.filter((t) => INTERNAL.test(t)),
    [],
  );
}

check(
  'the model-list card says how many models it tries',
  gateById('allowed-models')?.sends.includes(String(CROSS_PROVIDER_PROBES.length)),
  true,
);

done();
