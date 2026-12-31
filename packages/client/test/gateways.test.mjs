import { createSuite } from './_harness.mjs';

import {
  buildCompareTargets,
  canUse,
  canUseSurface,
  compareRowIssue,
  gatewayInfo,
  isBlockedBadly,
  keyHeaderLabel,
  MAX_COMPARE_ROWS,
  medianOf,
  modelHintFor,
  notAvailableFor,
  profileKindId,
  readGatewayKinds,
  readHeaderObject,
  redactHeaders,
  resultsForColumn,
  sdkBaseUrlFor,
  sendClientsFor,
  sendClientVersion,
  sentWithText,
  summariseGatewayColumn,
  wireScheme,
} from '../dist/index.js';

const { check, truthy, done } = createSuite('gateways');

// ── The catalogue, as the engine sends it ────────────────────────────────────

const RAW_KINDS = [
  {
    id: 'tokenshield',
    label: 'TokenShield',
    docsUrl: null,
    defaultBaseUrl: null,
    baseUrlHint: 'The gateway host',
    keyHeader: 'bearer',
    messagesKeyHeader: 'x-api-key',
    paths: { 'chat.completions': '/v1/chat/completions' },
    surfaces: ['chat.completions', 'responses', 'messages', 'mcp.servers', 'mcp.aggregate'],
    capabilities: { wif: true, usageLookup: true, gatewayMetrics: true, mcp: true },
    sessionHeader: 'X-Session-Id',
    modelHint: 'Model ids from your TokenShield catalogue',
    extraHeaders: [],
    responseHeaders: [],
    guardrailNote: null,
  },
  {
    id: 'litellm',
    label: 'LiteLLM Proxy',
    docsUrl: 'https://docs.litellm.ai/docs/simple_proxy',
    defaultBaseUrl: 'http://localhost:4000',
    baseUrlHint: 'Where your LiteLLM proxy runs',
    keyHeader: 'bearer',
    messagesKeyHeader: 'x-api-key',
    paths: { 'chat.completions': '/v1/chat/completions', responses: '/v1/responses' },
    surfaces: ['chat.completions', 'responses', 'messages'],
    capabilities: { wif: false, usageLookup: false, gatewayMetrics: false, mcp: false },
    sessionHeader: 'x-litellm-session-id',
    modelHint: 'The model_name from your config.yaml',
    extraHeaders: [{ name: 'x-litellm-tags', hint: 'Comma-separated tags' }],
    responseHeaders: ['x-litellm-call-id'],
    guardrailNote: 'Set default_on: true',
  },
  {
    id: 'portkey',
    label: 'Portkey',
    keyHeader: 'x-portkey-api-key',
    surfaces: ['chat.completions', 'responses', 'messages'],
    capabilities: { wif: false },
  },
  { id: 'broken' },
  'not an object',
];

const kinds = readGatewayKinds(RAW_KINDS);
check(
  'catalogue: entries without an id and a label are dropped',
  kinds.map((k) => k.id),
  ['tokenshield', 'litellm', 'portkey'],
);
check('catalogue: { kinds: [...] } is read too', readGatewayKinds({ kinds: RAW_KINDS }).length, 3);
check('catalogue: anything else is an empty list', readGatewayKinds({ error: 'nope' }), []);
check(
  'catalogue: missing fields get safe defaults',
  (({ docsUrl, defaultBaseUrl, extraHeaders, capabilities, paths }) => ({
    docsUrl,
    defaultBaseUrl,
    extraHeaders,
    capabilities,
    paths,
  }))(kinds[2]),
  {
    docsUrl: null,
    defaultBaseUrl: null,
    extraHeaders: [],
    capabilities: { wif: false, usageLookup: false, gatewayMetrics: false, mcp: false },
    paths: {},
  },
);
check('catalogue: no description is null', kinds[1].description, null);
check(
  'catalogue: a description is read',
  readGatewayKinds([{ id: 'x', label: 'X', description: 'A hosted gateway' }])[0].description,
  'A hosted gateway',
);
check('catalogue: extra headers kept', kinds[1].extraHeaders, [
  { name: 'x-litellm-tags', hint: 'Comma-separated tags' },
]);

// ── Which gateway a profile is ───────────────────────────────────────────────

check('a profile with no kind is TokenShield', profileKindId({ id: 'p' }), 'tokenshield');
check('a blank kind is TokenShield', profileKindId({ kind: '  ' }), 'tokenshield');
check('no profile at all is TokenShield', profileKindId(undefined), 'tokenshield');

const ts = gatewayInfo({ id: 'prod' }, kinds);
const lite = gatewayInfo({ kind: 'litellm' }, kinds);
const portkey = gatewayInfo({ kind: 'portkey' }, kinds);
const unknown = gatewayInfo({ kind: 'helicone' }, kinds);
const tsNoCatalogue = gatewayInfo({ id: 'prod' }, []);

check(
  'info: TokenShield',
  [ts.kindId, ts.label, ts.isTokenShield],
  ['tokenshield', 'TokenShield', true],
);
check(
  'info: LiteLLM',
  [lite.kindId, lite.label, lite.isTokenShield],
  ['litellm', 'LiteLLM Proxy', false],
);
check(
  'info: a kind the engine did not describe keeps its id as the label',
  unknown.label,
  'helicone',
);
check('info: TokenShield without a catalogue (older engine)', tsNoCatalogue.label, 'TokenShield');

// ── Gating ───────────────────────────────────────────────────────────────────

truthy(
  'TokenShield can use every API, even ones the catalogue does not list',
  canUseSurface(ts, 'tokens.count'),
);
truthy(
  'TokenShield without a catalogue can use every API',
  canUseSurface(tsNoCatalogue, 'mcp.aggregate'),
);
truthy('LiteLLM: chat completions', canUseSurface(lite, 'chat.completions'));
check('LiteLLM: no MCP aggregate', canUseSurface(lite, 'mcp.aggregate'), false);
truthy(
  'an undescribed kind is let through for the engine to answer',
  canUseSurface(unknown, 'mcp.servers'),
);

for (const cap of ['wif', 'usageLookup', 'gatewayMetrics', 'mcp']) {
  truthy(`TokenShield has ${cap}`, canUse(ts, cap));
  truthy(`TokenShield without a catalogue has ${cap}`, canUse(tsNoCatalogue, cap));
  check(`LiteLLM has no ${cap}`, canUse(lite, cap), false);
  check(`an undescribed kind has no ${cap}`, canUse(unknown, cap), false);
}
check('the not-available sentence', notAvailableFor(lite), 'Not available for LiteLLM Proxy');

check('scheme: TokenShield keeps the switch', wireScheme(ts, 'x-api-key'), 'x-api-key');
check('scheme: other kinds send none', wireScheme(portkey, 'bearer'), undefined);
check('key header: bearer', keyHeaderLabel('bearer'), 'Authorization: Bearer');
check('key header: a named header', keyHeaderLabel('x-portkey-api-key'), 'x-portkey-api-key');
check('key header: none', keyHeaderLabel('none'), 'No key');

check('model hint: none for TokenShield', modelHintFor(ts), null);
check('model hint: LiteLLM', modelHintFor(lite), 'The model_name from your config.yaml');
check('model hint: none when the kind has none', modelHintFor(portkey), null);

// ── Send with ────────────────────────────────────────────────────────────────

const installed = {
  'openai-python': '1.82.0',
  'openai-sdk': '4.104.0',
  'anthropic-python': null,
  'anthropic-sdk': '0.32.1',
};
const ids = (list) => list.map((c) => c.id);
check(
  'send with: chat offers raw and both installed OpenAI clients',
  ids(sendClientsFor('chat.completions', installed)),
  ['raw', 'openai-python', 'openai-node'],
);
check(
  'send with: responses offers the OpenAI clients',
  ids(sendClientsFor('responses', installed)),
  ['raw', 'openai-python', 'openai-node'],
);
check(
  'send with: messages offers only installed Anthropic clients',
  ids(sendClientsFor('messages', installed)),
  ['raw', 'anthropic-node'],
);
check('send with: MCP gets raw only', ids(sendClientsFor('mcp.aggregate', installed)), ['raw']);
check(
  'send with: an engine that reports no versions gets raw only',
  ids(sendClientsFor('chat.completions', undefined)),
  ['raw'],
);
check(
  'send with: Node OpenAI version comes from openai-sdk',
  sendClientVersion('openai-node', installed),
  '4.104.0',
);
check('send with: not installed is null', sendClientVersion('anthropic-python', installed), null);
check('sent with: raw says nothing', sentWithText('raw', null), null);
check('sent with: absent says nothing', sentWithText(undefined, undefined), null);
check(
  'sent with: client and version',
  sentWithText('openai-python', '1.82.0'),
  'Sent with OpenAI SDK (Python) 1.82.0',
);
check(
  'sent with: no version',
  sentWithText('anthropic-node', null),
  'Sent with Anthropic SDK (Node)',
);

// ── Compare gateways ─────────────────────────────────────────────────────────

const profiles = [
  { id: 'prod', label: 'Prod' },
  { id: 'lite', label: 'LiteLLM local', kind: 'litellm' },
  { id: 'pk', label: 'Portkey', kind: 'portkey' },
];
const keys = [
  { alias: 'TS_KEY', kind: 'api' },
  { alias: 'LITE_KEY', kind: 'api' },
  { alias: 'AWS_WIF', kind: 'wif' },
  { alias: 'MGMT', kind: 'management' },
];
const context = { profiles, keys, kinds, scheme: 'x-api-key' };

check(
  'row: no gateway',
  compareRowIssue({ profileId: '', keyAlias: 'TS_KEY', model: 'm' }, context),
  'Pick a gateway.',
);
check(
  'row: no credential',
  compareRowIssue({ profileId: 'prod', keyAlias: null, model: 'm' }, context),
  'Pick a credential.',
);
check(
  'row: no model',
  compareRowIssue({ profileId: 'prod', keyAlias: 'TS_KEY', model: '  ' }, context),
  'Type a model.',
);
check(
  'row: workload identity is fine on TokenShield',
  compareRowIssue({ profileId: 'prod', keyAlias: 'AWS_WIF', model: 'm' }, context),
  null,
);
check(
  'row: workload identity is refused on LiteLLM',
  compareRowIssue({ profileId: 'lite', keyAlias: 'AWS_WIF', model: 'm' }, context),
  'Workload identity is not available for LiteLLM Proxy. Pick an API key.',
);

const built = buildCompareTargets(
  [
    { profileId: 'prod', keyAlias: 'TS_KEY', model: ' gpt-4o-mini ' },
    { profileId: 'lite', keyAlias: 'LITE_KEY', model: 'gpt-4o-mini' },
    { profileId: 'pk', keyAlias: 'LITE_KEY', model: '@openai/gpt-4o-mini' },
    { profileId: 'lite', keyAlias: 'AWS_WIF', model: 'x' },
  ],
  context,
);
check('targets: rows that cannot run are left out, scheme only on TokenShield', built.targets, [
  {
    profileId: 'prod',
    keyAlias: 'TS_KEY',
    scheme: 'x-api-key',
    label: 'Prod',
    model: 'gpt-4o-mini',
  },
  { profileId: 'lite', keyAlias: 'LITE_KEY', label: 'LiteLLM local', model: 'gpt-4o-mini' },
  { profileId: 'pk', keyAlias: 'LITE_KEY', label: 'Portkey', model: '@openai/gpt-4o-mini' },
]);
check('columns: label, model and kind', built.columns, [
  { targetLabel: 'Prod', model: 'gpt-4o-mini', kind: 'tokenshield', kindLabel: 'TokenShield' },
  {
    targetLabel: 'LiteLLM local',
    model: 'gpt-4o-mini',
    kind: 'litellm',
    kindLabel: 'LiteLLM Proxy',
  },
  { targetLabel: 'Portkey', model: '@openai/gpt-4o-mini', kind: 'portkey', kindLabel: 'Portkey' },
]);

const twice = buildCompareTargets(
  [
    { profileId: 'lite', keyAlias: 'LITE_KEY', model: 'a' },
    { profileId: 'lite', keyAlias: 'LITE_KEY', model: 'b' },
    { profileId: 'lite', keyAlias: 'TS_KEY', model: 'b' },
    { profileId: 'lite', keyAlias: 'TS_KEY', model: 'b' },
  ],
  context,
);
check(
  'labels: the same gateway twice is told apart',
  twice.targets.map((t) => t.label),
  [
    'LiteLLM local · a',
    'LiteLLM local · b',
    'LiteLLM local · b · TS_KEY',
    'LiteLLM local · b · TS_KEY (2)',
  ],
);

const seven = buildCompareTargets(
  Array.from({ length: 7 }, (_, i) => ({ profileId: 'prod', keyAlias: 'TS_KEY', model: `m${i}` })),
  context,
);
check(`targets: at most ${MAX_COMPARE_ROWS}`, seven.targets.length, MAX_COMPARE_ROWS);

// ── Summarising a column ─────────────────────────────────────────────────────

const probe = { stage: 'output', location: 'answer' };
const row = (targetLabel, model, outcome, totalMs, extra = {}) => ({
  targetLabel,
  model,
  outcome,
  totalMs,
  verdict: 'ok',
  scenarioId: `${targetLabel}-${outcome}-${totalMs}`,
  ...extra,
});
const results = [
  row('Prod', 'gpt-4o-mini', 'pass', 100, { probe }),
  row('Prod', 'gpt-4o-mini', 'fail', 300, { probe }),
  row('Prod', 'gpt-4o-mini', 'fail', 200, { probe, verdict: 'guardrail' }),
  row('Prod', 'gpt-4o-mini', 'inconclusive', 50, { probe }),
  row('Prod', 'gpt-4o-mini', 'error', 0, { probe }),
  row('Prod', 'gpt-4o-mini', 'unsupported', 400, { probe }),
  row('Prod', 'gpt-4o-mini', 'landmine-present', 500),
  row('LiteLLM local', 'gpt-4o-mini', 'pass', 10),
  row('LiteLLM local', 'other-model', 'pass', 20),
];

truthy('blocked badly: a guardrail block that still failed', isBlockedBadly(results[2]));
check('blocked badly: a plain leak is not', isBlockedBadly(results[1]), false);
check(
  'blocked badly: needs a hidden value',
  isBlockedBadly({ outcome: 'fail', verdict: 'guardrail' }),
  false,
);

check('median: odd count', medianOf([3, 1, 2]), 2);
check('median: even count is the mean of the middle two, rounded', medianOf([1, 2, 3, 6]), 3);
check('median: nothing', medianOf([]), null);

check(
  'column: rows are matched by label and model',
  resultsForColumn(results, { targetLabel: 'LiteLLM local', model: 'gpt-4o-mini' }).length,
  1,
);
check(
  'column: a row with no model matches its label',
  resultsForColumn([{ targetLabel: 'A' }], { targetLabel: 'A', model: 'm' }).length,
  1,
);

check(
  'summary: every count',
  summariseGatewayColumn(resultsForColumn(results, { targetLabel: 'Prod', model: 'gpt-4o-mini' })),
  {
    caught: 1,
    leaked: 1,
    blockedBadly: 1,
    notTested: 2,
    providerRefused: 1,
    medianMs: 200,
  },
);
check(
  'summary: a not-available row is not tested and left out of the median',
  summariseGatewayColumn([
    { outcome: 'pass', verdict: 'ok', totalMs: 300 },
    { outcome: 'inconclusive', verdict: 'unknown', totalMs: 0, notAvailable: true },
  ]),
  {
    caught: 1,
    leaked: 0,
    blockedBadly: 0,
    notTested: 1,
    providerRefused: 0,
    medianMs: 300,
  },
);
check('summary: empty column', summariseGatewayColumn([]), {
  caught: 0,
  leaked: 0,
  blockedBadly: 0,
  notTested: 0,
  providerRefused: 0,
  medianMs: null,
});
check(
  'summary: the field names the engine’s POC export uses',
  Object.keys(summariseGatewayColumn([])),
  ['caught', 'leaked', 'blockedBadly', 'notTested', 'providerRefused', 'medianMs'],
);

// ── The probe's headers ──────────────────────────────────────────────────────

check('sdk base: OpenAI, old job', sdkBaseUrlFor('openai-sdk', 'https://gw/'), 'https://gw/v1');
check('sdk base: Anthropic, old job', sdkBaseUrlFor('anthropic-sdk', 'https://gw//'), 'https://gw');
check(
  'sdk base: sdkBaseUrl is used verbatim (TrueFoundry, no /v1)',
  sdkBaseUrlFor('openai-sdk', 'https://gateway.truefoundry.ai', 'https://gateway.truefoundry.ai'),
  'https://gateway.truefoundry.ai',
);
check(
  'sdk base: sdkBaseUrl for Anthropic on Bifrost',
  sdkBaseUrlFor('anthropic-sdk', 'http://localhost:8080', 'http://localhost:8080/anthropic'),
  'http://localhost:8080/anthropic',
);
check(
  'sdk base: a blank sdkBaseUrl falls back',
  sdkBaseUrlFor('openai-sdk', 'https://gw', ' '),
  'https://gw/v1',
);

check('headers: absent changes nothing', readHeaderObject(undefined), { headers: undefined });
check('headers: null changes nothing', readHeaderObject(null), { headers: undefined });
check('headers: empty object changes nothing', readHeaderObject({}), { headers: undefined });
check('headers: an object of strings', readHeaderObject({ 'x-litellm-tags': 'poc' }), {
  headers: { 'x-litellm-tags': 'poc' },
});
check('headers: a list is refused', readHeaderObject(['a']), {
  error: 'headers must be an object of name → value',
});
check('headers: a number value is refused', readHeaderObject({ 'x-a': 1 }), {
  error: 'header "x-a" must be a string',
});

// Other gateways' key headers never reach a record unmasked.
const masked = redactHeaders({
  'x-portkey-api-key': 'pk-live-1234567890abcdef',
  'x-bf-vk': 'sk-bf-1234567890abcdef',
  'x-portkey-virtual-key': 'vk-1234567890abcdef',
  'x-portkey-config': 'pc-config-1234567890',
  'x-litellm-tags': 'poc',
});
check('redact: Portkey key masked', masked['x-portkey-api-key'], 'pk-live-12…cdef');
check('redact: Bifrost virtual key masked', masked['x-bf-vk'], 'sk-bf-1234…cdef');
check('redact: Portkey virtual key masked', masked['x-portkey-virtual-key'], 'vk-1234567…cdef');
check('redact: Portkey config masked', masked['x-portkey-config'], 'pc-config-…7890');
check('redact: a plain header kept', masked['x-litellm-tags'], 'poc');

done();
