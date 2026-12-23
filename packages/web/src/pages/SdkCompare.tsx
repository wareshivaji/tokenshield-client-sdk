import { GitCompareArrows, Play } from 'lucide-react';
import { Fragment, useEffect, useMemo, useState } from 'react';

import { cn } from '../lib/utils';

import { readOutput, sdkModesFor, SURFACES } from '@tokenshield/client';
import type { AuthScheme, SdkMode, SdkOutcome } from '@tokenshield/client';

import { api, asError } from '../api';
import type { LabExchange } from '../api';
import { ExchangeDetail } from '../components/ExchangeDetail';
import { PageGuide } from '../components/PageGuide';
import { RequestComposer } from '../components/RequestComposer';
import {
  Button,
  Card,
  Chip,
  Empty,
  ErrorNotice,
  Field,
  Json,
  SectionTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SpendNote,
  Spinner,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  ToggleGroup,
  ToggleGroupItem,
  VerdictPill,
} from '../components/ui';
import { useComposer } from '../hooks/useComposer';
import type { ModelCatalogue } from '../hooks/useModelCatalogue';

const MODE_LABEL: Record<SdkMode, string> = {
  raw: 'Plain HTTP',
  'openai-sdk': 'OpenAI SDK — Node',
  'openai-python': 'OpenAI SDK — Python',
  'anthropic-sdk': 'Anthropic SDK — Node',
  'anthropic-python': 'Anthropic SDK — Python',
};

/** The package each mode runs, as a developer would install it. */
const MODE_PACKAGE: Record<SdkMode, string> = {
  raw: '—',
  'openai-sdk': 'openai (npm)',
  'openai-python': 'openai (pip)',
  'anthropic-sdk': '@anthropic-ai/sdk (npm)',
  'anthropic-python': 'anthropic (pip)',
};

const MODE_BLURB: Record<SdkMode, string> = {
  raw: 'A hand-built request that sends exactly what the body says.',
  'openai-sdk': 'OpenAI’s official JavaScript SDK, unmodified.',
  'openai-python': 'OpenAI’s official Python SDK, unmodified.',
  'anthropic-sdk': 'Anthropic’s official JavaScript SDK, unmodified.',
  'anthropic-python': 'Anthropic’s official Python SDK, unmodified.',
};

const ALL_MODES: readonly SdkMode[] = [
  'raw',
  'openai-sdk',
  'openai-python',
  'anthropic-sdk',
  'anthropic-python',
];

const SDK_MODES: readonly SdkMode[] = ALL_MODES.filter((m) => m !== 'raw');

/**
 * The APIs each SDK can send, derived from `sdkModesFor` in the client package
 * - the same source the Clients picker uses - so the table and the picker
 * cannot disagree.
 */
const COVERS: Record<SdkMode, string[]> = Object.fromEntries(
  ALL_MODES.map((mode) => [
    mode,
    SURFACES.filter((s) => sdkModesFor(s.id).includes(mode)).map((s) => s.label),
  ]),
) as Record<SdkMode, string[]>;

/**
 * The SDK version that actually sent the request, read from what it put on
 * the wire. The official SDKs stamp `x-stainless-package-version` and a user
 * agent like `OpenAI/JS 4.104.0` or `OpenAI/Python 1.59.0`. Used when the
 * engine could not say which version is installed.
 */
function versionSent(outcome: SdkOutcome): string | null {
  for (const attempt of outcome.attempts) {
    const headers = attempt.request.headers;
    for (const [name, value] of Object.entries(headers)) {
      if (name.toLowerCase() === 'x-stainless-package-version' && value) return value;
    }
    for (const [name, value] of Object.entries(headers)) {
      if (name.toLowerCase() !== 'user-agent') continue;
      const m = /\/(?:JS|Python)\s+([0-9][\w.-]*)/.exec(value);
      if (m?.[1] !== undefined) return m[1];
    }
  }
  return null;
}

/** Engine-reported installed versions first; what the wire said second. */
type Versions = Partial<Record<SdkMode, string | null>>;

interface SdkCompareProps {
  profileId: string;
  keyAlias: string | null;
  scheme: AuthScheme;
  onRecorded: () => void;
  catalogue: ModelCatalogue;
}

export function SdkCompare(props: SdkCompareProps) {
  const target = { profileId: props.profileId, keyAlias: props.keyAlias, scheme: props.scheme };
  const composer = useComposer({
    surfaces: SURFACES,
    initialSurfaceId: 'chat.completions',
    models: props.catalogue.models,
    modelsError: props.catalogue.error,
  });

  const available = useMemo(() => sdkModesFor(composer.surface.id), [composer.surface.id]);
  const [selected, setSelected] = useState<SdkMode[]>(['raw', 'openai-sdk']);
  const [maxRetries, setMaxRetries] = useState(0);
  const [running, setRunning] = useState(false);
  const [outcomes, setOutcomes] = useState<SdkOutcome[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  // What the engine says is installed (null = not installed). Read once; the
  // engine reports it in /api/config, so it is known before anything is sent.
  const [installed, setInstalled] = useState<Versions | null>(null);
  const [seen, setSeen] = useState<Partial<Record<SdkMode, string>>>({});

  useEffect(() => {
    let live = true;
    api
      .config()
      .then((cfg) => {
        if (live) setInstalled(cfg.sdkVersions ?? null);
      })
      .catch(() => {
        /* the table falls back to what each SDK sends */
      });
    return () => {
      live = false;
    };
  }, []);

  // Keep the selection legal when the API changes. Each vendor SDK reaches
  // only its own vendor's APIs - openai has no method for /v1/messages and
  // @anthropic-ai/sdk none for /v1/chat/completions - so an illegal choice is
  // dropped, and when that leaves no SDK at all, the one that CAN reach this
  // API is picked. Comparing plain HTTP against nothing is not a comparison.
  useEffect(() => {
    setSelected((current) => {
      const legal = current.filter((m) => available.includes(m));
      const sdk = available.find((m) => m !== 'raw');
      if (sdk !== undefined && !legal.some((m) => m !== 'raw')) legal.push(sdk);
      return legal.length > 0 ? legal : available.slice(0, 2);
    });
  }, [available]);

  function run(): void {
    if (!composer.parsed.ok || selected.length === 0 || running) return;
    setRunning(true);
    setError(null);
    setOutcomes(null);
    api
      .compare({
        ...target,
        surfaceId: composer.surface.id,
        body: composer.parsed.value,
        modes: selected,
        maxRetries,
      })
      .then((res) => {
        setOutcomes(res.outcomes);
        setSeen((prev) => {
          const next = { ...prev };
          for (const o of res.outcomes) {
            const v = o.mode === 'raw' ? null : versionSent(o);
            if (v !== null) next[o.mode] = v;
          }
          return next;
        });
      })
      .catch((err: unknown) => setError(asError(err)))
      .finally(() => {
        setRunning(false);
        props.onRecorded();
      });
  }

  return (
    <div className="space-y-5">
      <PageGuide
        purpose="Send the same request as plain HTTP and through the official OpenAI and Anthropic SDKs, in Node and Python, and see whether the developer gets the same answer. Only a real SDK shows what a developer’s error handling actually receives."
        steps={[
          'Pick the API above the request body. The table below shows which SDKs can send it, and the version installed.',
          'Choose Plain HTTP plus one or more SDKs, then press Send. Each client sends the request once.',
          'The headline says whether the clients agree. If they don’t, the same request got a different answer depending on who sent it.',
          'Open a client’s card to see what its error handling would receive, and the headers the SDK added on its own.',
          'Set SDK retries above 0 to watch the SDK retry a 429 or a server error by itself.',
        ]}
        goodLooksLike="Both clients agree. On an error, the SDK card shows a typed error with a status, a type and a code — not an untyped one."
      />

      <SdkCoverage currentSurfaceId={composer.surface.id} installed={installed} seen={seen} />

      <div className="grid gap-5 xl:grid-cols-2">
        <RequestComposer
          composer={composer}
          surfaces={SURFACES}
          showProbes
          extraControls={
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
              <Field label="Clients">
                {/* Multi-select, and that is the feature: running plain HTTP and
                    an SDK against the SAME request is how the two get compared.

                    `unavailable` is a distinct look rather than just "not
                    selected", so "can't" and "didn't" are different pictures. */}
                <ToggleGroup
                  type="multiple"
                  value={selected}
                  onValueChange={(v) => setSelected(v as SdkMode[])}
                  aria-label="Clients"
                >
                  {ALL_MODES.map((mode) => {
                    const usable = available.includes(mode);
                    return (
                      <ToggleGroupItem
                        key={mode}
                        value={mode}
                        disabled={!usable}
                        unavailable={!usable}
                        title={
                          usable
                            ? MODE_BLURB[mode]
                            : `This SDK has no way to call ${composer.surface.label}`
                        }
                      >
                        {MODE_LABEL[mode]}
                      </ToggleGroupItem>
                    );
                  })}
                </ToggleGroup>
              </Field>
              <Field label="SDK retries">
                <Select value={String(maxRetries)} onValueChange={(v) => setMaxRetries(Number(v))}>
                  <SelectTrigger size="sm" className="mono w-20" aria-label="SDK retries">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[0, 1, 2, 3].map((r) => (
                      <SelectItem key={r} value={String(r)} className="mono">
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Sent to the SDK as maxRetries. Raise it to watch the SDK retry a 429 or a server
                error on its own schedule.
              </p>
            </div>
          }
          actions={
            <Button
              type="button"
              onClick={run}
              disabled={running || !composer.parsed.ok || selected.length === 0}
            >
              {running ? <Spinner /> : <Play />}
              {running
                ? 'Running…'
                : `Send via ${selected.length} client${selected.length === 1 ? '' : 's'}`}
            </Button>
          }
          onSubmit={run}
          sendHint={
            <span className="inline-flex flex-wrap items-center gap-3">
              <SpendNote />
              <span className="text-xs text-muted-foreground">
                One call per client, one after another.
              </span>
            </span>
          }
        />

        <Card title="Do the clients agree?" subtitle="Same request, different clients.">
          <ErrorNotice error={error} title="Could not compare" className="mb-3" />
          {outcomes === null ? (
            running ? (
              <Empty>
                <span className="inline-flex items-center gap-2">
                  <Spinner /> Sending through each client in turn…
                </span>
              </Empty>
            ) : (
              <Empty icon={GitCompareArrows}>
                Send the same request as plain HTTP and through a real SDK to see where they differ.
              </Empty>
            )
          ) : (
            <Divergence outcomes={outcomes} />
          )}
        </Card>
      </div>

      {outcomes !== null && (
        <div className="grid gap-5 lg:grid-cols-2 2xl:grid-cols-3">
          {outcomes.map((outcome) => (
            <OutcomeCard key={outcome.mode} outcome={outcome} installed={installed} />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The four official SDKs: what each can send, and the version installed. A
 * row whose SDK can send the API picked above is marked, so the Clients picker
 * below is never a surprise.
 */
function SdkCoverage({
  currentSurfaceId,
  installed,
  seen,
}: {
  currentSurfaceId: string;
  installed: Versions | null;
  seen: Partial<Record<SdkMode, string>>;
}) {
  const usable = sdkModesFor(currentSurfaceId);
  return (
    <Card
      title="The SDKs compared"
      subtitle="Each one is checked against the same request sent as plain HTTP."
      flush
    >
      <Table className="table-fixed text-xs">
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead className="w-[26%]">SDK</TableHead>
            <TableHead className="w-[22%]">Package</TableHead>
            <TableHead className="w-[30%]">Can send</TableHead>
            <TableHead className="w-[22%]">Installed version</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {SDK_MODES.map((mode) => {
            const current = usable.includes(mode);
            const reported = installed?.[mode];
            const version = reported ?? seen[mode] ?? null;
            const missing = installed !== null && reported === null;
            return (
              <TableRow
                key={mode}
                data-state={current ? 'selected' : undefined}
                className="hover:bg-transparent"
              >
                <TableCell className="text-foreground">
                  <span className="inline-flex flex-wrap items-center gap-2">
                    {MODE_LABEL[mode]}
                    {current && <Chip tone="info">works with this API</Chip>}
                  </span>
                </TableCell>
                <TableCell className="mono text-muted-foreground">{MODE_PACKAGE[mode]}</TableCell>
                <TableCell className="text-muted-foreground">{COVERS[mode].join(', ')}</TableCell>
                <TableCell
                  className={cn(
                    'mono',
                    missing
                      ? 'text-warn-foreground'
                      : version !== null
                        ? 'text-foreground'
                        : 'text-muted-foreground',
                  )}
                >
                  {missing ? 'not installed' : (version ?? 'unknown until the first send')}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

/** The one-glance answer: did the clients agree? */
function Divergence({ outcomes }: { outcomes: SdkOutcome[] }) {
  const rows = outcomes.map((o) => {
    const last = o.attempts[o.attempts.length - 1];
    return {
      mode: o.mode,
      ok: o.ok,
      status: last?.response?.status ?? null,
      verdict: last?.verdict.kind ?? 'unknown',
      envelope: last?.verdict.envelope ?? 'none',
      attempts: o.attempts.length,
      reported: o.ok
        ? (readOutput(last?.surface ?? '', last?.response?.body).text ?? '(no text)')
        : `${o.failure?.name ?? 'Error'}: ${o.failure?.message ?? ''}`,
      totalMs: o.attempts.reduce((sum, a) => sum + a.timings.totalMs, 0),
    };
  });

  const statuses = new Set(rows.map((r) => String(r.status)));
  const oks = new Set(rows.map((r) => r.ok));
  const agree = statuses.size === 1 && oks.size === 1;

  return (
    <div className="space-y-3 animate-in fade-in-0">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill
          status={agree ? 'pass' : 'warn'}
          label={agree ? 'The clients agree' : 'The clients disagree'}
        />
        {!agree && (
          <span className="text-xs text-warn-foreground">
            The same request got a different answer depending on who sent it.
          </span>
        )}
      </div>
      <div className="overflow-hidden rounded-md border border-border">
        <Table className="table-fixed text-xs">
          <TableHeader className="bg-muted/40">
            <TableRow>
              <TableHead className="w-[22%]">Client</TableHead>
              <TableHead className="w-[12%]">HTTP</TableHead>
              <TableHead className="w-[22%]">Gateway answer</TableHead>
              <TableHead className="w-[16%]">Error format</TableHead>
              <TableHead className="w-[12%]">Attempts</TableHead>
              <TableHead className="w-[16%]">Time</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <Fragment key={r.mode}>
                <TableRow className="border-b-0 hover:bg-transparent">
                  <TableCell className="mono truncate text-foreground">
                    {MODE_LABEL[r.mode]}
                  </TableCell>
                  <TableCell className="mono text-foreground">{r.status ?? '—'}</TableCell>
                  <TableCell>
                    <VerdictPill kind={r.verdict} />
                  </TableCell>
                  <TableCell className="mono text-muted-foreground">
                    {r.envelope === 'none' ? '—' : r.envelope}
                  </TableCell>
                  <TableCell
                    className={cn(
                      'mono',
                      r.attempts > 1 ? 'text-warn-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {r.attempts}
                  </TableCell>
                  <TableCell className="mono text-muted-foreground">
                    {Math.round(r.totalMs)} ms
                  </TableCell>
                </TableRow>
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={6} className="pb-2.5 pt-0 text-xs">
                    <span className="text-muted-foreground">What the developer gets: </span>
                    <span className={r.ok ? 'text-foreground' : 'text-fail-foreground'}>
                      {r.reported.slice(0, 220)}
                    </span>
                  </TableCell>
                </TableRow>
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function OutcomeCard({ outcome, installed }: { outcome: SdkOutcome; installed: Versions | null }) {
  const [openAttempt, setOpenAttempt] = useState<LabExchange | null>(null);
  const version =
    outcome.mode === 'raw' ? null : (installed?.[outcome.mode] ?? versionSent(outcome));

  return (
    <Card
      title={version !== null ? `${MODE_LABEL[outcome.mode]} ${version}` : MODE_LABEL[outcome.mode]}
      subtitle={MODE_BLURB[outcome.mode]}
      right={
        <StatusPill
          status={outcome.ok ? 'pass' : 'fail'}
          label={outcome.ok ? 'Returned an answer' : 'Threw an error'}
        />
      }
      className="animate-in fade-in-0"
    >
      <div className="space-y-4">
        {outcome.failure !== undefined && (
          <div className="rounded-md border border-fail-foreground/30 bg-fail p-3">
            <div className="text-xs text-fail-foreground">
              What a developer&rsquo;s error handling receives
            </div>
            <div className="mono mt-1 text-sm text-foreground">{outcome.failure.name}</div>
            <div className="mt-1 break-words text-xs text-foreground">
              {outcome.failure.message}
            </div>
            <div className="mono mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>status: {outcome.failure.status ?? '—'}</span>
              <span>type: {outcome.failure.type ?? '—'}</span>
              <span>code: {outcome.failure.code ?? '—'}</span>
              <span className={outcome.failure.typed ? '' : 'text-warn-foreground'}>
                {outcome.failure.typed
                  ? 'a typed API error'
                  : 'untyped — the SDK could not tell what kind of error it was'}
              </span>
            </div>
          </div>
        )}

        {outcome.sdkHeaders.length > 0 && (
          <div>
            <SectionTitle>Headers the SDK added on its own</SectionTitle>
            <div className="flex flex-wrap gap-1">
              {outcome.sdkHeaders.map((h) => (
                <Chip key={h}>{h}</Chip>
              ))}
            </div>
          </div>
        )}

        <div>
          <SectionTitle>HTTP attempts ({outcome.attempts.length})</SectionTitle>
          <div className="space-y-1">
            {outcome.attempts.map((a, i) => {
              const open = openAttempt?.id === a.id;
              return (
                <Button
                  key={a.id}
                  type="button"
                  variant="outline"
                  onClick={() => setOpenAttempt(open ? null : a)}
                  aria-expanded={open}
                  className={cn(
                    'mono h-auto w-full justify-start gap-3 px-3 py-1.5 text-left text-xs font-normal text-muted-foreground',
                    open && 'border-ring/50 bg-secondary/60',
                  )}
                >
                  <span>#{i + 1}</span>
                  <span className="text-foreground">{a.response?.status ?? '—'}</span>
                  <span>{a.verdict.kind}</span>
                  <span className="ml-auto">{a.timings.totalMs} ms</span>
                </Button>
              );
            })}
          </div>
        </div>

        {openAttempt !== null && (
          <div className="-mx-4 -mb-4">
            <ExchangeDetail exchange={openAttempt} />
          </div>
        )}

        {outcome.ok && outcome.result !== undefined && (
          <div>
            <SectionTitle>What the SDK handed back</SectionTitle>
            <Json value={outcome.result} maxHeight={180} />
          </div>
        )}
      </div>
    </Card>
  );
}
