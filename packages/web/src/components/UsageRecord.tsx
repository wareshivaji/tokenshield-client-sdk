import { Database, RefreshCw } from 'lucide-react';
import { useContext, useState } from 'react';
import type { ReactNode } from 'react';

import { ApiError, api, asError } from '../api';
import type {
  LabExchange,
  UsageCheck,
  UsageLookupResult,
  UsageLookupStatus,
  UsageSpan,
} from '../api';
import { LabConfigContext, useProfile } from '../labContext';
import {
  Button,
  ErrorNotice,
  KeyValueList,
  Notice,
  Spinner,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './ui';
import type { CheckStatusLike, NoticeTone } from './ui';

/**
 * The gateway's own usage record for one exchange.
 *
 * Every call the gateway serves should leave one OTEL span in ClickHouse
 * (`ai_gateway_otel_spans`), and that span is what billing and the Traces page
 * are built from. The lab can compare it with what it saw on the wire: same
 * request id, same model, tokens that match the response. A call that worked
 * but left no record is the expensive kind of bug - usage nobody is billed for.
 *
 * Read only. The engine queries with a read-only user and writes nothing.
 */

const STATUS_PILL: Record<UsageLookupStatus, { status: CheckStatusLike; label: string }> = {
  found: { status: 'pass', label: 'Recorded' },
  pending: { status: 'warn', label: 'Not there yet' },
  not_recorded: { status: 'fail', label: 'Not recorded' },
  not_configured: { status: 'skip', label: 'Not set up' },
  error: { status: 'fail', label: 'Lookup failed' },
};

const STATUS_TONE: Record<UsageLookupStatus, NoticeTone> = {
  found: 'ok',
  pending: 'warn',
  not_recorded: 'fail',
  not_configured: 'info',
  error: 'fail',
};

/** One plain sentence per outcome, said before the engine's own message. */
const STATUS_SENTENCE: Record<UsageLookupStatus, string> = {
  found: 'The gateway recorded this call.',
  pending:
    'The record has not landed yet. It can take a few seconds to appear — check again shortly.',
  not_recorded:
    'The gateway left no usage record for this call. That is expected when it refused the call before any model ran (a bad key, for example); for a call that got an answer, the usage was not tracked.',
  not_configured: 'The engine has no ClickHouse read settings for this gateway.',
  error: 'The lookup itself failed, so nothing is known about the record either way.',
};

/** `prod-us` → `TSLAB_CLICKHOUSE_PROD_US`, the line the engine reads. */
function settingName(profileId: string): string {
  return `TSLAB_CLICKHOUSE_${profileId.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
}

function HowToTurnOn({ profileId, label }: { profileId: string; label: string }) {
  const envFile = useContext(LabConfigContext)?.envFile;
  const line = `${settingName(profileId)}=https://<host>:8443|<database>|<read-only user>|<password>`;
  return (
    <Notice tone="info" title={`Usage lookup is off for ${label}`}>
      <p>
        To compare this call with the gateway&rsquo;s usage record, give the engine read access to
        that gateway&rsquo;s ClickHouse. Add one line to the engine&rsquo;s{' '}
        <span className="mono">.env.local</span> and restart the engine:
      </p>
      <pre className="mono mt-2 overflow-x-auto rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground">
        {line}
      </pre>
      {envFile !== undefined && (
        <p className="mono break-all text-xs text-muted-foreground">{envFile}</p>
      )}
      <p className="text-muted-foreground">
        Use a read-only user. The lab only reads the usage table; it never writes.
      </p>
    </Notice>
  );
}

function fmt(value: string | number | null | undefined, suffix = ''): string {
  if (value === null || value === undefined || value === '') return '—';
  return `${value}${suffix}`;
}

function cost(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return `$${value.toFixed(6)}`;
}

function spanRows(span: UsageSpan): Array<[string, string]> {
  const status =
    span.statusCode !== null && span.statusCode !== undefined
      ? `${span.statusCode}${span.statusMessage ? ` · ${span.statusMessage}` : ''}`
      : fmt(span.statusMessage);
  return [
    ['Time', fmt(span.timestamp)],
    ['Span', fmt(span.spanName)],
    ['Endpoint', fmt(span.endpoint)],
    ['HTTP status', fmt(span.httpStatus)],
    ['Span status', status],
    ['Duration', fmt(span.durationMs, ' ms')],
    ['Provider', fmt(span.provider)],
    ['Signed in with', fmt(span.authMethod)],
    ['Model asked for', fmt(span.requestModel)],
    ['Model that answered', fmt(span.responseModel)],
    ['Input tokens', fmt(span.inputTokens)],
    ['Output tokens', fmt(span.outputTokens)],
    ['Cache read tokens', fmt(span.cacheReadTokens)],
    ['Cost (USD)', cost(span.costUsd)],
    ...extraRows(span),
  ];
}

/** The contract's span fields. Anything else the engine adds is listed after them. */
const SPAN_FIELDS = new Set([
  'timestamp',
  'durationMs',
  'statusCode',
  'statusMessage',
  'spanName',
  'endpoint',
  'provider',
  'requestModel',
  'responseModel',
  'httpStatus',
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'costUsd',
  'authMethod',
  'attributes',
]);

const EXTRA_LABEL: Record<string, string> = {
  traceId: 'Trace id',
  spanId: 'Span id',
  'bodies.requestBody': 'Request body captured (chars)',
  'bodies.responseBody': 'Response body captured (chars)',
  'bodies.toolCalls': 'Tool calls captured (chars)',
};

/** `someField` → `Some field`. */
function humanize(key: string): string {
  const spaced = key
    .replace(/[_.-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function text(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function extraRows(span: UsageSpan): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(span as unknown as Record<string, unknown>)) {
    if (SPAN_FIELDS.has(key)) continue;
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      for (const [sub, v] of Object.entries(value as Record<string, unknown>)) {
        const path = `${key}.${sub}`;
        rows.push([EXTRA_LABEL[path] ?? humanize(path), text(v)]);
      }
    } else {
      rows.push([EXTRA_LABEL[key] ?? humanize(key), text(value)]);
    }
  }
  return rows;
}

/** The span as a two-column table of field/value pairs, split in half on wide screens. */
function SpanTable({ span }: { span: UsageSpan }) {
  const rows = spanRows(span);
  const half = Math.ceil(rows.length / 2);
  const columns = [rows.slice(0, half), rows.slice(half)];
  return (
    <div className="grid gap-2 lg:grid-cols-2">
      {columns.map((column, i) => (
        <div key={i} className="overflow-hidden rounded-md border border-border">
          <Table className="table-fixed text-xs">
            <TableBody>
              {column.map(([label, value]) => (
                <TableRow key={label}>
                  <TableCell className="w-[45%] py-1.5 text-muted-foreground">{label}</TableCell>
                  <TableCell className="mono truncate py-1.5 text-foreground" title={value}>
                    {value}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ))}
    </div>
  );
}

function checkStatus(ok: boolean | null): { status: CheckStatusLike; label: string } {
  if (ok === true) return { status: 'pass', label: 'pass' };
  if (ok === false) return { status: 'fail', label: 'fail' };
  return { status: 'skip', label: 'unknown' };
}

function CheckTable({ checks }: { checks: UsageCheck[] }) {
  return (
    <div className="overflow-hidden rounded-md border border-border">
      <Table className="table-fixed text-xs">
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead className="w-[30%]">Check</TableHead>
            <TableHead className="w-[16%]">Result</TableHead>
            <TableHead className="w-[27%]">Expected</TableHead>
            <TableHead className="w-[27%]">Recorded</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {checks.map((c) => {
            const s = checkStatus(c.ok);
            return (
              <TableRow key={c.name}>
                <TableCell className="text-foreground">{c.name}</TableCell>
                <TableCell>
                  <StatusPill status={s.status} label={s.label} />
                </TableCell>
                <TableCell className="mono truncate text-muted-foreground" title={c.expected ?? ''}>
                  {c.expected ?? '—'}
                </TableCell>
                <TableCell className="mono truncate text-foreground" title={c.actual ?? ''}>
                  {c.actual ?? '—'}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function Result({ result }: { result: UsageLookupResult }) {
  const pill = STATUS_PILL[result.status] ?? { status: 'skip' as const, label: result.status };
  const checks = result.checks ?? [];
  const failed = checks.filter((c) => c.ok === false).length;
  const attributes = Object.entries(result.span?.attributes ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]): [string, string] => [k, text(v)]);

  const meta: ReactNode[] = [`Waited ${result.waitedMs.toLocaleString()} ms`];
  if (result.table) meta.push(<span className="mono">{result.table}</span>);
  if (result.requestId) meta.push(<span className="mono">request id {result.requestId}</span>);

  return (
    <div className="space-y-4 animate-in fade-in-0">
      <Notice
        tone={STATUS_TONE[result.status] ?? 'info'}
        title={STATUS_SENTENCE[result.status] ?? result.status}
        compact
      >
        {result.message && <p>{result.message}</p>}
      </Notice>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
        <StatusPill status={pill.status} label={pill.label} />
        {checks.length > 0 && (
          <StatusPill
            status={failed > 0 ? 'fail' : 'pass'}
            label={
              failed > 0
                ? `${failed} of ${checks.length} checks failed`
                : `${checks.length} checks passed`
            }
          />
        )}
        {meta.map((m, i) => (
          <span key={i} className="inline-flex items-center gap-3">
            {i > 0 && <span aria-hidden>·</span>}
            {m}
          </span>
        ))}
      </div>

      {checks.length > 0 && (
        <section>
          <h4 className="mb-2 text-2xs font-medium uppercase tracking-wider text-muted-foreground">
            What the record says versus what the lab saw
          </h4>
          <CheckTable checks={checks} />
        </section>
      )}

      {result.span !== null && (
        <section>
          <h4 className="mb-2 text-2xs font-medium uppercase tracking-wider text-muted-foreground">
            The record
          </h4>
          <SpanTable span={result.span} />
          {attributes.length > 0 && (
            <details className="group mt-2">
              <summary className="cursor-pointer select-none text-xs text-muted-foreground hover:text-foreground">
                {attributes.length} span attribute{attributes.length === 1 ? '' : 's'}
              </summary>
              <div className="mt-2 rounded-md border border-border bg-background/40 p-3">
                <KeyValueList entries={attributes} />
              </div>
            </details>
          )}
        </section>
      )}
    </div>
  );
}

export function UsageRecord({ exchange }: { exchange: LabExchange }) {
  const profile = useProfile(exchange.profileId);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<UsageLookupResult | null>(null);
  const [error, setError] = useState<Error | null>(null);

  // `false` means the engine knows about usage lookup and this gateway has no
  // settings for it. `undefined` means an engine that predates the feature:
  // the button is still offered, and a 404 below says so plainly.
  if (profile?.usageLookup === false) {
    return <HowToTurnOn profileId={exchange.profileId} label={exchange.profileLabel} />;
  }

  function lookup(): void {
    setBusy(true);
    setError(null);
    api
      .usageLookup(exchange.id)
      .then(setResult)
      .catch((err: unknown) => setError(asError(err)))
      .finally(() => setBusy(false));
  }

  // FastAPI's own answer for a route that does not exist is `{"detail":"Not
  // Found"}`. The engine's 404s say something specific ("No such exchange…"),
  // so only the bare one means "this engine has no usage lookup".
  const unsupported =
    error instanceof ApiError && error.status === 404 && error.message === 'Not Found';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={lookup} disabled={busy}>
          {busy ? <Spinner /> : result !== null ? <RefreshCw /> : <Database />}
          {busy
            ? 'Waiting for the record…'
            : result !== null
              ? 'Check again'
              : 'Check usage record'}
        </Button>
        <span className="text-xs text-muted-foreground">
          Reads the gateway&rsquo;s usage table for this request id. Free, read only.
        </span>
      </div>

      {unsupported ? (
        <Notice tone="info" compact title="This engine cannot look up usage records yet">
          <p>Update the engine to a version with the usage check, then try again.</p>
        </Notice>
      ) : (
        <ErrorNotice error={error} title="Usage lookup failed" compact />
      )}

      {result !== null && <Result result={result} />}
    </div>
  );
}
