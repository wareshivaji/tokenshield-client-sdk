import { GitCompareArrows, Play } from 'lucide-react';
import { Fragment, useEffect, useMemo, useState } from 'react';

import { cn } from '../lib/utils';

import { NO_STREAM_MODES, readOutput, sdkModesFor, SURFACES } from '@tokenshield/client';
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

interface ModeInfo {
  label: string;
  /** The package, as a developer installs it. */
  pkg: string;
  blurb: string;
  /** Why it cannot be picked when the engine reports it not installed. */
  missing: string;
}

/**
 * Every client SDK compare can drive. Names and order follow the clients our
 * docs tell customers they can use (cloudgov-ui models/model-samples.ts);
 * `raw` is the lab's own request, the baseline the others are compared with.
 */
const MODE_INFO: Record<SdkMode, ModeInfo> = {
  raw: {
    label: 'Lab baseline',
    pkg: '—',
    blurb: 'The lab’s own request: sends exactly what the body says.',
    missing: '',
  },
  'openai-python': {
    label: 'OpenAI Python',
    pkg: 'openai (pip)',
    blurb: 'OpenAI’s official Python SDK, unmodified.',
    missing: 'pip install openai',
  },
  langchain: {
    label: 'LangChain',
    pkg: 'langchain-openai (pip)',
    blurb: 'LangChain’s ChatOpenAI, pointed at the gateway.',
    missing: 'pip install langchain-openai',
  },
  'openai-sdk': {
    label: 'OpenAI Node.js',
    pkg: 'openai (npm)',
    blurb: 'OpenAI’s official Node.js SDK, unmodified.',
    missing: 'run npm install in tokenshield-client-sdk',
  },
  curl: {
    label: 'curl',
    pkg: 'curl',
    blurb: 'The curl command from the docs.',
    missing: 'needs curl on the engine’s machine',
  },
  requests: {
    label: 'REST API (Python)',
    pkg: 'requests (pip)',
    blurb: 'A plain POST from Python’s requests library.',
    missing: 'pip install requests',
  },
  langgraph: {
    label: 'LangGraph',
    pkg: 'langgraph (pip)',
    blurb: 'A LangGraph agent on ChatOpenAI, as in the docs.',
    missing: 'pip install langgraph langchain-openai',
  },
  llamaindex: {
    label: 'LlamaIndex',
    pkg: 'llama-index-llms-openai-like (pip)',
    blurb: 'LlamaIndex’s OpenAILike model, pointed at the gateway.',
    missing: 'pip install llama-index-llms-openai-like',
  },
  'go-openai': {
    label: 'Go OpenAI',
    pkg: 'github.com/openai/openai-go',
    blurb: 'OpenAI’s official Go SDK.',
    missing: 'needs Go on the engine’s machine',
  },
  litellm: {
    label: 'Python LiteLLM',
    pkg: 'litellm (pip)',
    blurb: 'LiteLLM’s completion call, sent to the gateway.',
    missing: 'pip install litellm',
  },
  crewai: {
    label: 'CrewAI',
    pkg: 'crewai (pip)',
    blurb: 'A CrewAI LLM, pointed at the gateway.',
    missing: 'CrewAI needs Python 3.13 or older',
  },
  'openai-agents': {
    label: 'OpenAI Agents SDK',
    pkg: 'openai-agents (pip)',
    blurb: 'An OpenAI Agents SDK agent on the chat completions model.',
    missing: 'pip install openai-agents',
  },
  'anthropic-sdk': {
    label: 'Anthropic Node.js',
    pkg: '@anthropic-ai/sdk (npm)',
    blurb: 'Anthropic’s official Node.js SDK, unmodified.',
    missing: 'run npm install in tokenshield-client-sdk',
  },
  'anthropic-python': {
    label: 'Anthropic Python',
    pkg: 'anthropic (pip)',
    blurb: 'Anthropic’s official Python SDK, unmodified.',
    missing: 'pip install anthropic',
  },
};

/** The picker and the table in three groups, each in the docs' order. */
const GROUPS: readonly { title: string; modes: readonly SdkMode[] }[] = [
  { title: 'Plain HTTP', modes: ['raw', 'curl', 'requests'] },
  {
    title: 'Official SDKs',
    modes: ['openai-python', 'openai-sdk', 'go-openai', 'anthropic-sdk', 'anthropic-python'],
  },
  {
    title: 'Frameworks',
    modes: ['langchain', 'langgraph', 'llamaindex', 'litellm', 'crewai', 'openai-agents'],
  },
];

/**
 * The APIs each client can send, derived from `sdkModesFor` in the client
 * package - the same source the Clients picker uses - so the table and the
 * picker cannot disagree.
 */
const COVERS = Object.fromEntries(
  GROUPS.flatMap((g) => g.modes).map((mode) => [
    mode,
    SURFACES.filter((s) => sdkModesFor(s.id).includes(mode)).map((s) => s.label),
  ]),
) as Record<SdkMode, string[]>;

/** Join names as a sentence: "A", "A and B", "A, B and C". */
function listNames(names: string[]): string {
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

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
      const m = /\/(?:JS|Python|Go)\s+([0-9][\w.-]*)/.exec(value);
      if (m?.[1] !== undefined) return m[1];
    }
  }
  return null;
}

/** Engine-reported installed versions first; what the wire said second. */
type Versions = Partial<Record<SdkMode, string | null>>;

/** The engine said which clients are installed, and this one is not. */
function notInstalled(mode: SdkMode, installed: Versions | null): boolean {
  return mode !== 'raw' && installed !== null && (installed[mode] ?? null) === null;
}

interface SdkCompareProps {
  profileId: string;
  keyAlias: string | null;
  scheme: AuthScheme | undefined;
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
    modelsLoading: props.catalogue.loading,
    reloadModels: props.catalogue.reload,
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

  // What can be picked: a client that can send this API and is installed.
  const pickable = useMemo(
    () => available.filter((m) => !notInstalled(m, installed)),
    [available, installed],
  );

  // Keep the selection legal when the API changes or the installed list
  // arrives. Each vendor SDK reaches only its own vendor's APIs, and the docs
  // show fewer clients for responses than for chat, so an illegal choice is
  // dropped, and when that leaves no client besides the baseline, the first
  // one that CAN send this API is picked. The baseline against nothing is not
  // a comparison.
  useEffect(() => {
    setSelected((current) => {
      const legal = current.filter((m) => pickable.includes(m));
      const other = pickable.find((m) => m !== 'raw');
      if (other !== undefined && !legal.some((m) => m !== 'raw')) legal.push(other);
      return legal.length > 0 ? legal : pickable.slice(0, 2);
    });
  }, [pickable]);

  // The groups as this API sees them: clients that cannot send it are left
  // out (the table above says what each can send), and an empty group goes.
  const groups = GROUPS.map((g) => ({
    title: g.title,
    modes: g.modes.filter((m) => available.includes(m)),
  })).filter((g) => g.modes.length > 0);
  const missing = available.filter((m) => notInstalled(m, installed));
  const body: unknown = composer.parsed.ok ? composer.parsed.value : null;
  const streaming =
    typeof body === 'object' && body !== null && (body as { stream?: unknown }).stream === true;
  const unstreamed = streaming ? selected.filter((m) => NO_STREAM_MODES.includes(m)) : [];

  function run(): void {
    if (!composer.parsed.ok || composer.missingModel || selected.length === 0 || running) return;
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
        purpose="Send the same request through the clients our docs tell customers they can use — the official SDKs, the Python frameworks, curl — and see whether every developer gets the same answer. Only a real client shows what a developer’s error handling actually receives."
        steps={[
          'Pick the API above the request body. The table below shows which clients can send it, and the version installed.',
          'Keep the lab baseline and add the clients to compare, then press Send. Each client sends the request once.',
          'The headline says whether the clients agree. If they don’t, the same request got a different answer depending on who sent it.',
          'Open a client’s card to see what its error handling would receive, and the headers it added on its own.',
          'Set retries above 0 to watch a client retry a 429 or a server error by itself.',
        ]}
        goodLooksLike="Every client agrees. On an error, an SDK card shows a typed error with a status, a type and a code — not an untyped one."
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
                {/* Multi-select, and that is the feature: running the baseline
                    and real clients against the SAME request is how they get
                    compared. One toggle group per group, sharing one selection.

                    `unavailable` is a distinct look rather than just "not
                    selected", so "not installed" and "didn't" are different
                    pictures. */}
                <div className="space-y-2">
                  {groups.map((group) => (
                    <div
                      key={group.title}
                      className="grid items-start gap-x-3 gap-y-1 sm:grid-cols-[7.5rem_minmax(0,1fr)]"
                    >
                      <span className="pt-1 text-xs text-muted-foreground">{group.title}</span>
                      <ToggleGroup
                        type="multiple"
                        value={selected.filter((m) => group.modes.includes(m))}
                        onValueChange={(v) =>
                          setSelected((current) => [
                            ...current.filter((m) => !group.modes.includes(m)),
                            ...(v as SdkMode[]),
                          ])
                        }
                        aria-label={`Clients: ${group.title}`}
                      >
                        {group.modes.map((mode) => {
                          const absent = notInstalled(mode, installed);
                          return (
                            <ToggleGroupItem
                              key={mode}
                              value={mode}
                              disabled={absent}
                              unavailable={absent}
                              title={
                                absent
                                  ? `Not installed: ${MODE_INFO[mode].missing}`
                                  : MODE_INFO[mode].blurb
                              }
                            >
                              {MODE_INFO[mode].label}
                            </ToggleGroupItem>
                          );
                        })}
                      </ToggleGroup>
                    </div>
                  ))}
                </div>
              </Field>
              <Field label="Retries">
                <Select value={String(maxRetries)} onValueChange={(v) => setMaxRetries(Number(v))}>
                  <SelectTrigger size="sm" className="mono w-20" aria-label="Retries">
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
              <div className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
                {missing.length > 0 && (
                  <p className="text-warn-foreground">
                    Not installed on the engine, so it can’t be picked:{' '}
                    {missing
                      .map((m) => `${MODE_INFO[m].label} (${MODE_INFO[m].missing})`)
                      .join('; ')}
                    .
                  </p>
                )}
                {unstreamed.length > 0 && (
                  <p>
                    {listNames(unstreamed.map((m) => MODE_INFO[m].label))} will send this without
                    streaming: {unstreamed.length === 1 ? 'its' : 'their'} docs sample doesn’t
                    stream.
                  </p>
                )}
                <p>
                  Retries go to each client that has a retry setting. Raise it to watch a client
                  retry a 429 or a server error on its own schedule.
                </p>
              </div>
            </div>
          }
          actions={
            <Button
              type="button"
              onClick={run}
              disabled={
                running || !composer.parsed.ok || composer.missingModel || selected.length === 0
              }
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
                Send the same request through the lab baseline and real clients to see where they
                differ.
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
 * Every client the docs offer, in three groups: what each can send, and the
 * version installed. A row whose client can send the API picked above is
 * marked, so the Clients picker below is never a surprise.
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
      title="The clients compared"
      subtitle="The clients our docs show customers. Each is checked against the lab’s own request."
      flush
    >
      <Table className="table-fixed text-xs">
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead className="w-[28%]">Client</TableHead>
            <TableHead className="w-[26%]">Package</TableHead>
            <TableHead className="w-[22%]">Can send</TableHead>
            <TableHead className="w-[24%]">Installed version</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {GROUPS.map((group) => (
            <Fragment key={group.title}>
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={4} className="bg-muted/20 py-1.5 text-muted-foreground">
                  {group.title}
                </TableCell>
              </TableRow>
              {group.modes
                .filter((mode) => mode !== 'raw')
                .map((mode) => {
                  const current = usable.includes(mode);
                  const absent = notInstalled(mode, installed);
                  const version = installed?.[mode] ?? seen[mode] ?? null;
                  return (
                    <TableRow
                      key={mode}
                      data-state={current ? 'selected' : undefined}
                      className="hover:bg-transparent"
                    >
                      <TableCell className="text-foreground">
                        <span className="inline-flex flex-wrap items-center gap-2">
                          {MODE_INFO[mode].label}
                          {current && <Chip tone="info">works with this API</Chip>}
                          {NO_STREAM_MODES.includes(mode) && <Chip>doesn’t stream</Chip>}
                        </span>
                      </TableCell>
                      <TableCell className="mono break-words text-muted-foreground">
                        {MODE_INFO[mode].pkg}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {COVERS[mode].join(', ')}
                      </TableCell>
                      <TableCell
                        className={cn(
                          absent
                            ? 'text-warn-foreground'
                            : version !== null
                              ? 'mono text-foreground'
                              : 'text-muted-foreground',
                        )}
                      >
                        {absent ? (
                          <>
                            Not installed
                            <span className="block text-muted-foreground">
                              {MODE_INFO[mode].missing}
                            </span>
                          </>
                        ) : (
                          (version ?? 'unknown until the first send')
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
            </Fragment>
          ))}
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
                    {MODE_INFO[r.mode].label}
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
      title={
        version !== null
          ? `${MODE_INFO[outcome.mode].label} ${version}`
          : MODE_INFO[outcome.mode].label
      }
      subtitle={MODE_INFO[outcome.mode].blurb}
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
            <SectionTitle>Headers the client added on its own</SectionTitle>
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
            <SectionTitle>What the client handed back</SectionTitle>
            <Json value={outcome.result} maxHeight={180} />
          </div>
        )}
      </div>
    </Card>
  );
}
