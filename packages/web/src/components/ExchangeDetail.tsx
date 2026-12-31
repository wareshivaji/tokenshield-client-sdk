import { Check, Terminal } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';

import {
  canUse,
  notAvailableFor,
  sendClientLabel,
  toCurl,
  unknownFieldsIn,
} from '@tokenshield/client';
import type { BudgetScope } from '@tokenshield/client';

import { credentialLabel } from '../api';
import type { LabExchange } from '../api';
import { useGateway } from '../labContext';
import { cn } from '../lib/utils';
import { UsageRecord } from './UsageRecord';
import {
  Button,
  Chip,
  ErrorNotice,
  Json,
  KeyValueList,
  Notice,
  SectionTitle,
  Stat,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  VerdictPill,
} from './ui';

/**
 * Headers worth pulling to the front. These are exactly the ones a browser
 * cannot read for itself — the gateway sets no CORS ExposeHeaders — which is
 * why every call goes through the lab backend.
 *
 * Matched by family as well as by name: the gateway keeps adding budget scopes
 * (team arrived after key, user and group) and `X-TokenShield-*` headers
 * (vector-store retrieval), and a fixed list went stale each time.
 */
const SIGNAL_HEADERS = new Set([
  'x-request-id',
  'x-organization-id',
  'retry-after',
  'x-should-retry',
  'mcp-session-id',
  'x-mcp-tool-calls',
  'x-mcp-tool-errors',
]);

function isSignalHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    SIGNAL_HEADERS.has(lower) ||
    lower.startsWith('x-tokenshield-') ||
    /^x-([a-z]+-)?budget-/.test(lower)
  );
}

function HeaderTable({
  headers,
  highlight,
  alsoHighlight = [],
}: {
  headers: Record<string, string>;
  highlight: boolean;
  /** Another kind of gateway's own headers, named by its kind. */
  alsoHighlight?: readonly string[];
}) {
  const entries = Object.entries(headers).sort(([a], [b]) => a.localeCompare(b));
  const extra = new Set(alsoHighlight.map((h) => h.toLowerCase()));
  if (entries.length === 0) {
    return <p className="text-xs text-muted-foreground">No headers.</p>;
  }
  return (
    <div className="overflow-hidden rounded-md border border-border">
      <Table className="mono table-fixed text-xs">
        <TableBody>
          {entries.map(([name, value]) => {
            const isSignal = highlight && (isSignalHeader(name) || extra.has(name.toLowerCase()));
            return (
              <TableRow key={name} className={cn(isSignal && 'bg-info/40 hover:bg-info/60')}>
                <TableCell
                  className={cn(
                    'w-[38%] break-all py-1.5 align-top',
                    isSignal ? 'text-info-foreground' : 'text-muted-foreground',
                  )}
                >
                  {name}
                </TableCell>
                <TableCell
                  className={cn(
                    'break-all py-1.5',
                    isSignal ? 'text-info-foreground' : 'text-foreground',
                  )}
                >
                  {value}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function CurlButton({ exchange }: { exchange: LabExchange }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      onClick={() => {
        void navigator.clipboard
          .writeText(toCurl(exchange))
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
          .catch(() => setCopied(false));
      }}
      variant="outline"
      size="sm"
      title="The credential is written as $TOKENSHIELD_KEY, never the real value"
    >
      {copied ? <Check className="text-ok-foreground" /> : <Terminal />}
      {copied ? 'Copied' : 'Copy as curl'}
    </Button>
  );
}

// ── Reading the record ───────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** `someNewField` → `Some new field`, for signal fields this build has no label for. */
function humanize(key: string): string {
  const spaced = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function display(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (Array.isArray(value)) return value.map((v) => display(v)).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/**
 * Labels for the gateway signal, in reading order. Anything the engine sends
 * that is not here is still shown, under a label made from its name, so a new
 * header reaches the screen before this list catches up with it.
 */
const SIGNAL_LABELS: ReadonlyArray<readonly [string, string]> = [
  ['requestId', 'Request id'],
  ['organizationId', 'Organization'],
  ['retryAfterSeconds', 'Retry after (s)'],
  ['shouldRetry', 'Should retry'],
  ['guardrailMs', 'Guardrail check (ms)'],
  ['mcpSessionId', 'MCP session'],
  ['mcpToolCalls', 'MCP tool calls'],
  ['mcpToolErrors', 'MCP tool errors'],
  ['vectorStores', 'Vector stores'],
  ['retrievedChunks', 'Retrieved chunks'],
  ['retrievalErrors', 'Retrieval errors'],
];

function signalEntries(signal: Record<string, unknown>): Array<readonly [string, ReactNode]> {
  const known = new Map(SIGNAL_LABELS);
  const out: Array<readonly [string, ReactNode]> = [];
  for (const [key, label] of SIGNAL_LABELS) {
    if (signal[key] !== undefined) out.push([label, display(signal[key])]);
  }
  for (const [key, value] of Object.entries(signal)) {
    if (key === 'budget' || known.has(key) || value === undefined) continue;
    out.push([humanize(key), display(value)]);
  }
  return out;
}

const BUDGET_SCOPE_LABEL: Record<string, string> = {
  request: 'Request',
  org: 'Organization',
  organization: 'Organization',
  team: 'Team',
  key: 'Key',
  user: 'User',
  group: 'Group',
};

const BUDGET_SCOPE_ORDER = ['org', 'organization', 'request', 'team', 'group', 'user', 'key'];

function money(value: unknown): string {
  return typeof value === 'number' ? `$${value.toFixed(value < 1 ? 4 : 2)}` : display(value);
}

/**
 * The user scope's grant breakdown: base budget plus what a manager granted,
 * and when the soonest grant runs out. Any other extra field is shown as sent.
 */
const BUDGET_EXTRA_LABEL: Record<string, string> = {
  base: 'base',
  granted: 'granted',
  grantExpires: 'grant expires',
  source: 'source',
};

function budgetExtraLabel(key: string): string {
  return BUDGET_EXTRA_LABEL[key] ?? humanize(key).toLowerCase();
}

function budgetExtraValue(key: string, value: unknown): string {
  return key === 'base' || key === 'granted' ? money(value) : display(value);
}

/** Every budget scope the gateway reported, one row each, extra fields kept. */
function BudgetTable({ budget }: { budget: Record<string, unknown> }) {
  const scopes = Object.entries(budget)
    .filter((entry): entry is [string, BudgetScope & Record<string, unknown>] => isRecord(entry[1]))
    .sort(
      ([a], [b]) =>
        (BUDGET_SCOPE_ORDER.indexOf(a) + 1 || 99) - (BUDGET_SCOPE_ORDER.indexOf(b) + 1 || 99),
    );
  if (scopes.length === 0) return null;
  return (
    <div className="overflow-hidden rounded-md border border-border">
      <Table className="table-fixed text-xs">
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead className="w-[18%]">Scope</TableHead>
            <TableHead className="w-[18%]">Spend</TableHead>
            <TableHead className="w-[18%]">Limit</TableHead>
            <TableHead className="w-[18%]">Warning</TableHead>
            <TableHead>Other</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {scopes.map(([scope, s]) => {
            const extra = Object.entries(s).filter(
              ([k]) => k !== 'limit' && k !== 'spend' && k !== 'warning',
            );
            return (
              <TableRow key={scope}>
                <TableCell className="text-foreground">
                  {BUDGET_SCOPE_LABEL[scope] ?? humanize(scope)}
                </TableCell>
                <TableCell className="mono text-foreground">{money(s.spend)}</TableCell>
                <TableCell className="mono text-foreground">{money(s.limit)}</TableCell>
                <TableCell>
                  {s.warning !== undefined ? (
                    <Chip tone={s.warning === 'exceeded' ? 'fail' : 'warn'}>{s.warning}</Chip>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="mono break-all text-muted-foreground">
                  {extra.length === 0
                    ? '—'
                    : extra
                        .map(([k, v]) => `${budgetExtraLabel(k)} ${budgetExtraValue(k, v)}`)
                        .join(' · ')}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/** Verdict fields every engine sends; anything else is shown as extra detail. */
const VERDICT_CORE = new Set(['kind', 'envelope', 'detail', 'code', 'type', 'landmineId']);
const GUARDRAIL_FIELDS = new Set([
  'guardrailType',
  'guardrailName',
  'guardrailStage',
  'guardrailMessage',
  'guardrailRule',
  'message',
]);

const GUARDRAIL_TYPE_LABEL: Record<string, string> = {
  PII_DETECTION: 'PII detection',
  CONTENT_MODERATION: 'Content moderation',
  PROMPT_INJECTION: 'Prompt injection',
  CUSTOM_CODE: 'Custom code',
};

/** Input blocks cost nothing at the provider; output blocks were paid for and withheld. */
const GUARDRAIL_STAGE_LABEL: Record<string, string> = {
  input: 'On the request — the model never ran',
  output: 'On the answer — the model ran and was paid for, the answer was withheld',
};

interface GuardrailInfo {
  type?: string;
  name?: string;
  stage?: string;
  rule?: string;
  message: string;
}

/**
 * What blocked the request, when a guardrail did. Read from the verdict when
 * the engine supplies it, otherwise from the gateway's own error body - the
 * block carries `guardrailType` and a readable `message` either way.
 */
function guardrailInfo(exchange: LabExchange): GuardrailInfo | null {
  const v = exchange.verdict as unknown as Record<string, unknown>;
  const body = isRecord(exchange.response?.body) ? exchange.response.body : {};
  const nested = isRecord(body['error']) ? body['error'] : {};
  const type = str(v['guardrailType']) ?? str(body['guardrailType']);
  if (exchange.verdict.kind !== 'guardrail' && type === undefined) return null;
  const info: GuardrailInfo = {
    message:
      str(v['guardrailMessage']) ??
      str(v['message']) ??
      str(body['message']) ??
      str(nested['message']) ??
      exchange.verdict.detail,
  };
  if (type !== undefined) info.type = type;
  const name = str(v['guardrailName']) ?? str(body['guardrailName']);
  if (name !== undefined) info.name = name;
  const stage = str(v['guardrailStage']);
  if (stage !== undefined) info.stage = stage;
  const rule = str(v['guardrailRule']);
  if (rule !== undefined) info.rule = rule;
  return info;
}

function Overview({ exchange }: { exchange: LabExchange }) {
  const verdict = exchange.verdict as unknown as Record<string, unknown>;
  const guardrail = guardrailInfo(exchange);
  const signal = (exchange.gateway ?? {}) as Record<string, unknown>;
  const signalRows = signalEntries(signal);
  const budget = isRecord(signal['budget']) ? signal['budget'] : null;
  // What another kind of gateway said about the call: its own response headers
  // (call id, cost, guardrails applied) and OpenRouter's cost.
  const facts = (exchange.gatewayFacts ?? []).filter(
    (f) => typeof f.name === 'string' && f.name !== '',
  );

  const classification: Array<readonly [string, ReactNode]> = [
    ['Envelope', exchange.verdict.envelope],
  ];
  if (exchange.verdict.code !== undefined) classification.push(['Code', exchange.verdict.code]);
  if (exchange.verdict.type !== undefined) classification.push(['Type', exchange.verdict.type]);
  if (exchange.verdict.landmineId !== undefined) {
    classification.push(['Known defect', exchange.verdict.landmineId]);
  }
  for (const [key, value] of Object.entries(verdict)) {
    if (VERDICT_CORE.has(key) || (guardrail !== null && GUARDRAIL_FIELDS.has(key))) continue;
    if (value === undefined) continue;
    classification.push([humanize(key), display(value)]);
  }

  return (
    <div className="space-y-5">
      <section>
        <SectionTitle>Classification</SectionTitle>
        <div className="space-y-3 rounded-md border border-border bg-background/40 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <VerdictPill kind={exchange.verdict.kind} />
            <span className="text-sm text-foreground">{exchange.verdict.detail}</span>
          </div>
          <KeyValueList entries={classification} />
        </div>
      </section>

      {guardrail !== null && (
        <section>
          <SectionTitle>Guardrail</SectionTitle>
          <Notice
            tone="warn"
            compact
            title={
              guardrail.type !== undefined
                ? `${GUARDRAIL_TYPE_LABEL[guardrail.type] ?? humanize(guardrail.type)} guardrail`
                : 'Blocked by a guardrail'
            }
          >
            {/* The engine now puts the gateway's own sentence in the verdict
                detail, shown just above - so it is repeated here only when
                this is a different, more specific line. */}
            {guardrail.message !== exchange.verdict.detail && <p>{guardrail.message}</p>}
            {(guardrail.name !== undefined ||
              guardrail.stage !== undefined ||
              guardrail.rule !== undefined) && (
              <KeyValueList
                className="mt-2"
                entries={[
                  ...(guardrail.name !== undefined ? [['Name', guardrail.name] as const] : []),
                  ...(guardrail.type !== undefined ? [['Type', guardrail.type] as const] : []),
                  ...(guardrail.stage !== undefined
                    ? [
                        [
                          'Blocked',
                          GUARDRAIL_STAGE_LABEL[guardrail.stage] ?? guardrail.stage,
                        ] as const,
                      ]
                    : []),
                  ...(guardrail.rule !== undefined ? [['Rule', guardrail.rule] as const] : []),
                ]}
              />
            )}
          </Notice>
        </section>
      )}

      {exchange.transportError !== undefined && (
        <ErrorNotice error={exchange.transportError} title="No response" compact />
      )}

      <section>
        <SectionTitle>Gateway signal</SectionTitle>
        {signalRows.length > 0 ? (
          <div className="rounded-md border border-border bg-background/40 p-3">
            <KeyValueList entries={signalRows} />
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            The gateway sent none of its own headers on this response.
          </p>
        )}
      </section>

      {facts.length > 0 && (
        <section>
          <SectionTitle>Gateway facts</SectionTitle>
          <div className="rounded-md border border-border bg-background/40 p-3">
            <KeyValueList entries={facts.map((f) => [f.name, display(f.value)] as const)} />
          </div>
        </section>
      )}

      {budget !== null && Object.keys(budget).length > 0 && (
        <section>
          <SectionTitle>Budgets</SectionTitle>
          <BudgetTable budget={budget} />
        </section>
      )}
    </div>
  );
}

export function ExchangeDetail({
  exchange,
  inCard = false,
}: {
  exchange: LabExchange;
  /** Rendered as a card's body rather than expanded inline under a table row. */
  inCard?: boolean;
}) {
  const res = exchange.response;
  const stray = unknownFieldsIn(exchange.surface, exchange.request.body);
  const streamed = res?.chunks !== undefined && res.chunks.length > 0;
  const gateway = useGateway(exchange.profileId);
  const sentWith =
    exchange.client !== undefined && exchange.client !== 'raw'
      ? `${sendClientLabel(exchange.client)}${exchange.clientVersion ? ` ${exchange.clientVersion}` : ''}`
      : null;

  return (
    <div
      className={cn(
        'space-y-4 p-4 animate-in fade-in-0',
        !inCard && 'border-t border-border bg-background/50',
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
          <Stat
            label="Status"
            value={res !== undefined ? `${res.status} ${res.statusText}` : '—'}
          />
          <Stat label="First byte" value={`${exchange.timings.ttfbMs} ms`} />
          <Stat label="Total" value={`${exchange.timings.totalMs} ms`} />
          {/* Absent on engines older than workload identity support, where
              it could only have been a key - but saying so would be a guess. */}
          {exchange.credential !== undefined && (
            <Stat
              label="Signed in with"
              mono={false}
              value={credentialLabel(exchange.credential)}
            />
          )}
          <Stat label="Auth header" value={exchange.authScheme} />
          {sentWith !== null && <Stat label="Sent with" mono={false} value={sentWith} />}
        </div>
        <CurlButton exchange={exchange} />
      </div>

      <Tabs defaultValue="overview">
        <TabsList aria-label="Exchange sections">
          <TabsTrigger value="overview" className="text-xs">
            Overview
          </TabsTrigger>
          <TabsTrigger value="request" className="text-xs">
            Request
          </TabsTrigger>
          <TabsTrigger value="response" className="text-xs">
            Response
            {res !== undefined && <span className="mono text-2xs opacity-70">{res.status}</span>}
          </TabsTrigger>
          <TabsTrigger value="usage" className="text-xs">
            Usage record
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="pt-2">
          <Overview exchange={exchange} />
        </TabsContent>

        <TabsContent value="request" className="space-y-4 pt-2">
          <p className="mono break-all text-xs text-foreground">
            <span className="mr-2 text-info-foreground">{exchange.request.method}</span>
            {exchange.request.url}
          </p>
          <section>
            <SectionTitle>Headers</SectionTitle>
            <HeaderTable headers={exchange.request.headers} highlight={false} />
          </section>
          {/*
            What was sent that this surface's contract does not list. On a
            recorded exchange this is the durable answer to "did we send a field
            the endpoint never accepted" — which is the first question when a
            result looks wrong and nothing errored.
          */}
          {stray.length > 0 && (
            <Notice tone="warn" compact title="Fields outside this surface's contract">
              <p className="flex flex-wrap items-center gap-1">
                {stray.map((f) => (
                  <Chip key={f} tone="warn">
                    {f}
                  </Chip>
                ))}
              </p>
            </Notice>
          )}
          {exchange.request.body !== undefined && (
            <section>
              <SectionTitle>Body</SectionTitle>
              <Json value={exchange.request.body} maxHeight={260} />
            </section>
          )}
        </TabsContent>

        <TabsContent value="response" className="space-y-4 pt-2">
          {exchange.transportError !== undefined && (
            <ErrorNotice error={exchange.transportError} title="No response" compact />
          )}
          <section>
            <SectionTitle
              right={
                <span className="text-2xs text-info-foreground">Gateway signal highlighted</span>
              }
            >
              Headers
            </SectionTitle>
            <HeaderTable
              headers={res?.headers ?? {}}
              highlight
              alsoHighlight={gateway.isTokenShield ? [] : (gateway.kind?.responseHeaders ?? [])}
            />
          </section>
          {streamed && (
            <p className="text-xs text-muted-foreground">
              Streamed: {res.chunks?.length ?? 0} frames recorded.
            </p>
          )}
          {res?.body !== undefined && (
            <section>
              <SectionTitle>Body</SectionTitle>
              <Json value={res.body} />
            </section>
          )}
          {res?.body === undefined && res?.bodyText !== undefined && res.bodyText.length > 0 && (
            <section>
              <SectionTitle>Body (not JSON)</SectionTitle>
              <pre className="mono max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-background p-3 text-xs text-foreground">
                {res.bodyText}
              </pre>
            </section>
          )}
        </TabsContent>

        {/* Kept mounted: a lookup can take seconds, and its result should
            survive a look at the Request tab and back. */}
        <TabsContent value="usage" forceMount className="pt-2 data-[state=inactive]:hidden">
          {canUse(gateway, 'usageLookup') ? (
            <UsageRecord exchange={exchange} />
          ) : (
            <Notice tone="info" compact title={notAvailableFor(gateway)}>
              Only TokenShield keeps a usage record the lab can look up. What {gateway.label} said
              about this call is under Gateway facts on the Overview tab.
            </Notice>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
