import { ChevronRight, FileDown, ListChecks, Play, Square } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';

import { SUITES } from '@tokenshield/client';
import type {
  AuthScheme,
  Expectation,
  ScenarioOutcome,
  ScenarioReport,
  ScenarioResult,
} from '@tokenshield/client';

import { api, asError } from '../api';
import type { LabConfigResponse, LabExchange, ScenarioSuiteInfo } from '../api';
import { ExchangeDetail } from '../components/ExchangeDetail';
import { PageGuide } from '../components/PageGuide';
import { cn } from '../lib/utils';
import {
  Button,
  Card,
  Checkbox,
  Chip,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  Notice,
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
  Tabs,
  TabsList,
  TabsTrigger,
  VerdictPill,
} from '../components/ui';
import type { CheckStatusLike } from '../components/ui';
import type { ModelCatalogue } from '../hooks/useModelCatalogue';

/**
 * Stands in for "no second gateway" inside the comparison dropdown.
 *
 * The state itself is still `''`; this value never leaves the Select. Radix
 * reserves the empty string to mean "nothing is selected", so an item carrying
 * `value=""` throws on mount - and "one target only" is a genuine choice a
 * reader picks, not an absence. The two are translated at the Select's edge so
 * nothing downstream has to know about the sentinel.
 */
const NO_SECOND_TARGET = '__none__';

/*
 * What a reader sees for each outcome. The identifiers stay as they are in the
 * code and the exported report; only the words on screen are plain. Three of
 * them are the everyday answers - passed, failed, couldn't tell - and two name
 * the special cases a suite is built to carry: a gateway bug we already know
 * about, and a feature that is still being built.
 */
const OUTCOME_TONE: Record<ScenarioOutcome, CheckStatusLike> = {
  pass: 'pass',
  fail: 'fail',
  'landmine-present': 'warn',
  'landmine-changed': 'warn',
  'not-implemented': 'skip',
  inconclusive: 'skip',
  error: 'skip',
};

const OUTCOME_LABEL: Record<ScenarioOutcome, string> = {
  pass: 'Passed',
  fail: 'Failed',
  'landmine-present': 'Known gateway bug',
  'landmine-changed': 'Known bug changed',
  'not-implemented': 'Not built yet',
  inconclusive: 'Couldn’t tell',
  error: 'Couldn’t tell',
};

/** The sentence beside each result, so no row needs a legend to read. */
function reasonFor(row: ScenarioResult): string {
  const failures = row.failures.join('; ');
  switch (row.outcome) {
    case 'pass':
      return 'Answered as expected.';
    case 'fail':
      return failures || 'The answer did not match what was expected.';
    case 'landmine-present':
      return `The known bug${row.landmine !== undefined ? ` ${row.landmine}` : ''} is still there.`;
    case 'landmine-changed':
      return `The known bug${row.landmine !== undefined ? ` ${row.landmine}` : ''} no longer shows up the same way. It may have been fixed — worth a look.${failures ? ` ${failures}` : ''}`;
    case 'not-implemented':
      return row.notImplemented ?? 'This part of the gateway is still being built.';
    case 'inconclusive':
      return `The gateway refused the request before anything could be checked.${failures ? ` ${failures}` : ''}`;
    case 'error':
      return `No answer came back.${failures ? ` ${failures}` : ''}`;
  }
}

const SOURCE_NOTE: Record<string, string> = {
  openai: 'Expectation from OpenAI’s published API behaviour',
  anthropic: 'Expectation from Anthropic’s published Messages API',
  'mcp-spec': 'Expectation from the MCP specification',
  litellm:
    'Expectation from documented LiteLLM behaviour — not checked against a local LiteLLM here',
  measured: 'Only what this gateway was seen doing. It cannot tell you the behaviour is right',
  cloudgov: 'CloudGov-only feature. Checks only that what a client sends and reads is unchanged',
};

const VERDICT_WORDS: Record<string, string> = {
  ok: 'a normal answer',
  auth: 'a sign-in refusal',
  'model-denied': 'model not allowed for this key',
  'org-policy': 'refused by the organization’s settings',
  'no-credential': 'no provider credential for the model',
  budget: 'a budget cap',
  ratelimit: 'the rate limit',
  guardrail: 'a guardrail block',
  'ip-blocked': 'an IP block',
  'tool-policy': 'a tool policy refusal',
  'not-found': 'not found',
  'bad-request': 'a rejected request',
  'server-error': 'a gateway error',
  'transport-error': 'no answer at all',
  unknown: 'an unclassified answer',
};

const ENVELOPE_WORDS: Record<string, string> = {
  openai: 'in the OpenAI error format',
  anthropic: 'in the Anthropic error format',
  flat: 'as a plain error string',
};

/** One expectation, in words: "HTTP 401 · a sign-in refusal · in the OpenAI error format". */
function describeExpectation(expect: Expectation | undefined): string {
  if (expect === undefined) return '—';
  const parts: string[] = [];
  if (expect.status !== undefined) {
    parts.push(
      Array.isArray(expect.status)
        ? `HTTP ${expect.status.join(' or ')}`
        : `HTTP ${String(expect.status)}`,
    );
  }
  if (expect.verdict !== undefined) parts.push(VERDICT_WORDS[expect.verdict] ?? expect.verdict);
  if (expect.envelope !== undefined && ENVELOPE_WORDS[expect.envelope] !== undefined) {
    parts.push(ENVELOPE_WORDS[expect.envelope] as string);
  }
  if (expect.contains !== undefined) parts.push(`reply contains “${expect.contains}”`);
  for (const h of expect.headers ?? []) parts.push(`header ${h} present`);
  for (const [path, want] of Object.entries(expect.bodyPath ?? {})) {
    parts.push(want === true ? `body has ${path}` : `${path} = ${JSON.stringify(want)}`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Any answer';
}

/**
 * Expectations by scenario id. The suite LIST comes from the engine; the
 * expectations are read from the same TypeScript definitions the engine's copy
 * is generated from (scenario-body parity keeps the two identical), so the
 * preview shows exactly what the run will check.
 */
const EXPECTATIONS = new Map<string, Expectation>(
  SUITES.flatMap((s) => s.scenarios.map((sc) => [sc.id, sc.expect] as const)),
);

interface ScenariosProps {
  config: LabConfigResponse;
  profileId: string;
  keyAlias: string | null;
  scheme: AuthScheme;
  onRecorded: () => void;
  catalogue: ModelCatalogue;
}

export function Scenarios(props: ScenariosProps) {
  // Fetched rather than imported, matching PromptLab: the engine decides which
  // suites exist. See docs/CONVERGENCE.md Phase 1.
  const [suites, setSuites] = useState<ScenarioSuiteInfo[]>([]);
  const [suitesLoaded, setSuitesLoaded] = useState(false);
  const [suiteId, setSuiteId] = useState('');

  useEffect(() => {
    let live = true;
    void api
      .scenarioSuites()
      .then((s) => {
        if (!live) return;
        setSuites(s);
        setSuiteId((current) => (current === '' ? (s[0]?.id ?? '') : current));
      })
      .catch((e: unknown) => {
        if (live) setError(asError(e));
      })
      .finally(() => {
        if (live) setSuitesLoaded(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const suite = useMemo(() => suites.find((s) => s.id === suiteId) ?? suites[0], [suites, suiteId]);
  const pendingCount = suite?.scenarios.filter((sc) => sc.notImplemented !== undefined).length ?? 0;

  const [secondProfile, setSecondProfile] = useState('');
  const models = props.catalogue.models;
  const [model, setModel] = useState('');
  const [embedModel, setEmbedModel] = useState('');
  const [includeSpending, setIncludeSpending] = useState(true);
  const [paceMs, setPaceMs] = useState(0);

  const [running, setRunning] = useState(false);
  const [live, setLive] = useState<ScenarioResult[]>([]);
  const [total, setTotal] = useState(0);
  const [report, setReport] = useState<ScenarioReport | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [exported, setExported] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Defaults come from the shared catalogue, which distinguishes chat models
  // from embedding models so each picker starts on something plausible.
  useEffect(() => {
    setModel((cur) => (models.some((m) => m.id === cur) ? cur : props.catalogue.defaultModel));
    setEmbedModel((cur) =>
      models.some((m) => m.id === cur) ? cur : props.catalogue.defaultEmbedModel,
    );
  }, [models, props.catalogue.defaultModel, props.catalogue.defaultEmbedModel]);

  function run(): void {
    if (suite === undefined) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setLive([]);
    setTotal(0);
    setReport(null);
    setError(null);
    setExported(null);

    const targets = [
      {
        profileId: props.profileId,
        keyAlias: props.keyAlias,
        scheme: props.scheme,
        label:
          props.config.profiles.find((p) => p.id === props.profileId)?.label ?? props.profileId,
      },
    ];
    if (secondProfile.length > 0 && secondProfile !== props.profileId) {
      targets.push({
        profileId: secondProfile,
        keyAlias: props.keyAlias,
        scheme: props.scheme,
        label: props.config.profiles.find((p) => p.id === secondProfile)?.label ?? secondProfile,
      });
    }

    void api
      .runScenarios(
        { suiteId: suite.id, targets, model, embedModel, paceMs, includeSpending },
        {
          onStart: (s) => setTotal(s.total),
          onResult: (r) => setLive((prev) => [...prev, r]),
          onDone: (rep) => setReport(rep),
          onError: (err) => setError(err),
          signal: controller.signal,
        },
      )
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(asError(err));
      })
      .finally(() => {
        setRunning(false);
        abortRef.current = null;
        props.onRecorded();
      });
  }

  function exportReport(): void {
    setExporting(true);
    api
      .exportReport()
      .then((r) => setExported(r.mdPath))
      .catch((err: unknown) => setError(asError(err)))
      .finally(() => setExporting(false));
  }

  const rows = report?.results ?? live;
  const counts = report?.tally;
  const spending = suite?.scenarios.filter((s) => s.spends).length ?? 0;
  const couldNotTell = (counts?.inconclusive ?? 0) + (counts?.error ?? 0);

  return (
    <div className="space-y-5">
      <PageGuide
        purpose="Run a saved set of tests against the gateway and see which still behave as expected. Use it to check nothing has changed since last time, or to compare two gateways."
        steps={[
          'Pick a suite. The table under it lists every test: what it checks, the answer it expects, and whether it reaches a provider.',
          'Pick the model to use, then press Run suite. Results arrive one test at a time.',
          'Read the Result column: Passed, Failed or Couldn’t tell, with the reason next to it. Click a row to see the full request and response.',
          'To spend nothing, untick “Include tests that reach a provider” and run only the free ones.',
          'To compare two gateways, pick one under “Compare against”. Each row is labelled with the gateway it ran on.',
          'Press Export to save the results as a Markdown and JSON report you can paste into a ticket.',
        ]}
        goodLooksLike="Every test passes except the ones marked as a known gateway bug — those are expected until the bug is fixed."
      />

      <Card
        title="Suite"
        subtitle={suite?.description ?? ''}
        right={
          report !== null ? (
            <Button
              type="button"
              onClick={exportReport}
              disabled={exporting}
              variant="outline"
              size="sm"
              title="Writes a JSON and a Markdown report to out/ — the lab's only disk write"
            >
              {exporting ? <Spinner /> : <FileDown />}
              Export report
            </Button>
          ) : undefined
        }
      >
        {!suitesLoaded ? (
          <Loading>Loading suites…</Loading>
        ) : (
          <Tabs value={suiteId} onValueChange={setSuiteId}>
            <TabsList aria-label="Suite">
              {suites.map((s) => (
                <TabsTrigger key={s.id} value={s.id} className="text-xs">
                  {s.title}
                  <span className="mono text-xs text-muted-foreground">{s.scenarios.length}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )}

        {suite !== undefined && <SuitePreview suite={suite} />}

        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Model">
            <Select
              value={model === '' ? undefined : model}
              onValueChange={setModel}
              disabled={models.length === 0}
            >
              <SelectTrigger aria-label="Model">
                <SelectValue placeholder="No models for this credential" />
              </SelectTrigger>
              <SelectContent>
                {models.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Embedding model">
            <Select
              value={embedModel === '' ? undefined : embedModel}
              onValueChange={setEmbedModel}
              disabled={models.length === 0}
            >
              <SelectTrigger aria-label="Embedding model">
                <SelectValue placeholder="No models for this credential" />
              </SelectTrigger>
              <SelectContent>
                {models.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Compare against" hint="Run the same suite on a second gateway">
            <Select
              value={secondProfile === '' ? NO_SECOND_TARGET : secondProfile}
              onValueChange={(v) => setSecondProfile(v === NO_SECOND_TARGET ? '' : v)}
            >
              <SelectTrigger aria-label="Compare against">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_SECOND_TARGET}>Nothing — one gateway only</SelectItem>
                {props.config.profiles
                  .filter((p) => p.id !== props.profileId)
                  .map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.label}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          <Field
            label="Pause between tests"
            hint="Raise it if the key has a requests-per-minute cap"
          >
            <Select value={String(paceMs)} onValueChange={(v) => setPaceMs(Number(v))}>
              <SelectTrigger aria-label="Pause between tests">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[0, 250, 500, 1000].map((ms) => (
                  <SelectItem key={ms} value={String(ms)}>
                    {ms} ms
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>

        <label
          htmlFor="include-spending"
          className="mt-4 flex items-center gap-2 text-xs text-muted-foreground"
        >
          <Checkbox
            id="include-spending"
            checked={includeSpending}
            onCheckedChange={(v) => setIncludeSpending(v === true)}
          />
          <span className="text-foreground">Include tests that reach a provider</span>
          <span>
            ({spending} of {suite?.scenarios.length ?? 0})
          </span>
        </label>

        {/*
          Said before the run, not after. A suite that is *expected* to report
          some tests as not built yet should say so up front — otherwise the
          first reading of the result looks like the gateway is broken.
        */}
        {pendingCount > 0 && (
          <Notice tone="info" compact className="mt-3">
            {pendingCount} of {suite?.scenarios.length ?? 0} tests here check a feature that is
            still being built. They describe how it <em>should</em> work, so &ldquo;Not built
            yet&rdquo; is the expected result, not a fault. If one passes, the feature has landed.
          </Notice>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button type="button" onClick={run} disabled={running || suite === undefined}>
            {running ? <Spinner /> : <Play />}
            {running ? `Running… ${live.length} of ${total || '?'}` : 'Run suite'}
          </Button>
          {running && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => abortRef.current?.abort()}
              className="border-destructive/50 text-destructive-foreground hover:bg-destructive/15"
            >
              <Square />
              Stop
            </Button>
          )}
          {includeSpending && spending > 0 ? (
            <>
              <SpendNote />
              <span className="text-xs text-muted-foreground">
                {spending} of {suite?.scenarios.length ?? 0} tests reach a provider.
              </span>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">
              One test at a time, so a key with a rate limit is not overrun.
            </span>
          )}
        </div>

        {running && total > 0 && (
          <div
            className="mt-3 h-1 overflow-hidden rounded-full bg-secondary"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={live.length}
            aria-label="Suite progress"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300"
              style={{ width: `${Math.min(100, (live.length / total) * 100)}%` }}
            />
          </div>
        )}

        <ErrorNotice error={error} title="The suite failed" compact className="mt-3" />
        {exported !== null && (
          <Notice tone="ok" compact title="Report written" className="mt-3">
            <span className="mono">{exported}</span>
          </Notice>
        )}
      </Card>

      {counts !== undefined && (
        <Card
          title="Summary"
          subtitle={`${report?.suiteTitle} · ${Math.round(report?.durationMs ?? 0).toLocaleString()} ms`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status="pass" label={`${counts.pass} passed`} />
            {counts.fail > 0 && <StatusPill status="fail" label={`${counts.fail} failed`} />}
            {couldNotTell > 0 && (
              <StatusPill status="skip" label={`${couldNotTell} couldn’t tell`} />
            )}
            {counts['landmine-present'] > 0 && (
              <StatusPill
                status="warn"
                label={`${counts['landmine-present']} known gateway bug${counts['landmine-present'] === 1 ? '' : 's'} still there`}
              />
            )}
            {counts['landmine-changed'] > 0 && (
              <StatusPill
                status="warn"
                label={`${counts['landmine-changed']} known bug${counts['landmine-changed'] === 1 ? '' : 's'} changed`}
              />
            )}
            {counts['not-implemented'] > 0 && (
              <StatusPill status="skip" label={`${counts['not-implemented']} not built yet`} />
            )}
          </div>
          <ul className="mt-3 space-y-1 text-xs leading-relaxed text-muted-foreground">
            <li>
              <span className="text-foreground">Known gateway bug</span> — the test describes a bug
              we already know about, and it is still there. Expected until it is fixed.
            </li>
            <li>
              <span className="text-foreground">Known bug changed</span> — that bug no longer shows
              up the same way. It was probably fixed; worth a look.
            </li>
            <li>
              <span className="text-foreground">Couldn&rsquo;t tell</span> — the gateway refused the
              request before anything could be checked, or nothing came back. Draw no conclusion
              from it.
            </li>
          </ul>
        </Card>
      )}

      {rows.length > 0 && <ResultTable rows={rows} />}
      {rows.length === 0 && !running && (
        <Card title="Results" subtitle="Nothing run yet">
          <Empty icon={ListChecks}>Pick a suite and press Run suite.</Empty>
        </Card>
      )}
    </div>
  );
}

/**
 * Every test in the suite, before anything runs: what it checks, the answer
 * it expects, and whether it costs money. A known-bug test expects the BUGGY
 * answer, and a not-built-yet test expects the TARGET one, so both say so.
 */
function SuitePreview({ suite }: { suite: ScenarioSuiteInfo }) {
  return (
    <div className="mt-4 overflow-hidden rounded-md border border-border">
      <Table className="table-fixed text-xs">
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead className="w-[28%]">Test</TableHead>
            <TableHead className="w-[34%]">What it checks</TableHead>
            <TableHead className="w-[28%]">Expected answer</TableHead>
            <TableHead className="w-[10%]">Spends</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {suite.scenarios.map((sc) => (
            <TableRow key={sc.id} className="hover:bg-transparent">
              <TableCell className="align-top">
                <div className="text-foreground">{sc.title}</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {sc.landmine !== undefined && (
                    <Chip tone="warn" title="The expected answer is the bug's current behaviour">
                      known gateway bug {sc.landmine}
                    </Chip>
                  )}
                  {sc.notImplemented !== undefined && (
                    <Chip title="The expected answer is how it should work once built">
                      not built yet
                    </Chip>
                  )}
                  <Chip title={SOURCE_NOTE[sc.reference] ?? 'A published contract'}>
                    source: {sc.reference}
                  </Chip>
                </div>
              </TableCell>
              <TableCell className="whitespace-normal break-words align-top leading-relaxed text-muted-foreground">
                {sc.why}
              </TableCell>
              <TableCell className="whitespace-normal break-words align-top leading-relaxed text-foreground">
                {sc.landmine !== undefined && (
                  <span className="text-muted-foreground">Today, with the bug: </span>
                )}
                {sc.notImplemented !== undefined && (
                  <span className="text-muted-foreground">Once built: </span>
                )}
                {describeExpectation(EXPECTATIONS.get(sc.id))}
              </TableCell>
              <TableCell className="align-top text-muted-foreground">
                {sc.spends ? 'Yes' : 'No'}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function ResultTable({ rows }: { rows: ScenarioResult[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<LabExchange | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const multiTarget = new Set(rows.map((r) => r.targetLabel)).size > 1;
  const columns = multiTarget ? 7 : 6;

  function toggle(row: ScenarioResult): void {
    const key = `${row.targetLabel}:${row.scenarioId}`;
    if (openId === key) {
      setOpenId(null);
      setDetail(null);
      return;
    }
    setOpenId(key);
    setDetail(null);
    setError(null);
    api
      .exchange(row.exchangeId)
      .then(setDetail)
      .catch((err: unknown) => setError(asError(err)));
  }

  return (
    <Card
      title="Results"
      subtitle={multiTarget ? 'Two gateways — compare the rows' : `${rows.length} tests`}
      flush
    >
      <Table className="table-fixed text-xs">
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead className="w-8 px-0" aria-label="Open" />
            {multiTarget && <TableHead className="w-32">Gateway</TableHead>}
            <TableHead className="w-[28%]">Test</TableHead>
            <TableHead className="w-36">Result</TableHead>
            <TableHead>Why</TableHead>
            <TableHead className="w-32">Gateway answer</TableHead>
            <TableHead className="w-20">Time</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const key = `${row.targetLabel}:${row.scenarioId}`;
            const open = openId === key;
            return (
              <Fragment key={key}>
                <TableRow
                  onClick={() => toggle(row)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggle(row);
                    }
                  }}
                  tabIndex={0}
                  aria-expanded={open}
                  data-state={open ? 'selected' : undefined}
                  className="cursor-pointer animate-in fade-in-0"
                >
                  <TableCell className="px-0 text-center align-top">
                    <ChevronRight
                      aria-hidden
                      className={cn(
                        'mt-0.5 inline size-3.5 text-muted-foreground transition-transform',
                        open && 'rotate-90',
                      )}
                    />
                  </TableCell>
                  {multiTarget && (
                    <TableCell className="truncate align-top text-muted-foreground">
                      {row.targetLabel}
                    </TableCell>
                  )}
                  <TableCell className="whitespace-normal break-words align-top text-foreground">
                    {row.title}
                  </TableCell>
                  <TableCell className="align-top">
                    <StatusPill
                      status={OUTCOME_TONE[row.outcome]}
                      label={OUTCOME_LABEL[row.outcome]}
                    />
                  </TableCell>
                  <TableCell className="whitespace-normal break-words align-top leading-relaxed text-muted-foreground">
                    {reasonFor(row)}
                  </TableCell>
                  <TableCell className="align-top">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mono text-foreground">{row.status ?? '—'}</span>
                      <VerdictPill kind={row.verdict} />
                    </div>
                  </TableCell>
                  <TableCell className="mono align-top text-muted-foreground">
                    {row.totalMs} ms
                  </TableCell>
                </TableRow>
                {open && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={columns} className="p-0">
                      {error !== null ? (
                        <div className="p-4">
                          <ErrorNotice error={error} title="Could not load this request" compact />
                        </div>
                      ) : detail === null ? (
                        <Loading>Loading the request…</Loading>
                      ) : (
                        <ExchangeDetail exchange={detail} />
                      )}
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}
