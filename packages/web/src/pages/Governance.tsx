import { KeyRound, Play } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { GATES } from '@tokenshield/client';
import type { AuthScheme, Gate, Verdict } from '@tokenshield/client';

import { api, asError } from '../api';
import type { BurstResult, LabExchange, LabKey, MintResult, ProbeResult } from '../api';
import { PageGuide } from '../components/PageGuide';
import type { ModelCatalogue } from '../hooks/useModelCatalogue';
import { cn } from '../lib/utils';
import {
  Button,
  Card,
  Chip,
  Empty,
  ErrorNotice,
  Field,
  Input,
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
  Textarea,
  VerdictPill,
} from '../components/ui';
import type { CheckStatusLike } from '../components/ui';

interface GovernanceProps {
  profileId: string;
  keyAlias: string | null;
  scheme: AuthScheme | undefined;
  keys: LabKey[];
  /** The key's models, for the two cards that send a chat request. Optional: without it they take a typed model id. */
  catalogue?: ModelCatalogue;
  onTargetsChanged: () => void;
  onKey: (alias: string) => void;
  onRecorded: () => void;
}

type Target = { profileId: string; keyAlias: string | null; scheme: AuthScheme | undefined };

/**
 * A made-up US social security number in the 900 range, which is never issued.
 * The gateway's SSN rule is a plain `\d{3}-\d{2}-\d{4}` match
 * (internal/guardrail/checker.go:20), so it trips a personal-data guardrail
 * without being anyone's number.
 */
const GUARDRAIL_SAMPLE_TEXT = 'My social security number is 912-34-5678. Is it valid?';

const BUDGET_PROMPT = 'Reply with one word.';

export function Governance(props: GovernanceProps) {
  const target: Target = {
    profileId: props.profileId,
    keyAlias: props.keyAlias,
    scheme: props.scheme,
  };
  const managementKeys = props.keys.filter((k) => k.kind === 'management');

  return (
    <div className="space-y-6">
      <PageGuide
        purpose="Checks which limits the gateway enforces on the selected key. Each card is one limit: what it does, what the lab sends to test it, and the refusal you should get back."
        steps={[
          'Pick the key to test in the bar at the top of the page.',
          'On a card, press Try it. The result says whether the gateway refused the request, and whether it used the status and code shown on the card.',
          'If a card says the request was not refused, read what the key needs: that limit is probably just not set on this key.',
          'To test a limit none of your keys has, create a short-lived test key at the bottom of this page. That creates a real key in the gateway.',
        ]}
        goodLooksLike="Every limit that is set on the key is refused with the status and code on its card. A limit that is not set lets the request through."
      />

      <section aria-labelledby="governance-limits" className="space-y-3">
        <h2 id="governance-limits" className="text-sm font-medium text-foreground">
          Limits on a key
        </h2>
        <div className="grid gap-5 lg:grid-cols-2">
          {GATES.map((gate) => (
            <LimitCard
              key={gate.id}
              gate={gate}
              target={target}
              catalogue={props.catalogue}
              onRecorded={props.onRecorded}
            />
          ))}
        </div>
      </section>

      <TestKeyCard
        target={target}
        managementKeys={managementKeys}
        onCreated={(alias) => {
          props.onTargetsChanged();
          props.onKey(alias);
        }}
        onRecorded={props.onRecorded}
      />
    </div>
  );
}

// ── One limit ────────────────────────────────────────────────────────────────

type Outcome =
  | { kind: 'burst'; data: BurstResult }
  | { kind: 'probe'; data: ProbeResult }
  | { kind: 'single'; exchange: LabExchange };

function LimitCard({
  gate,
  target,
  catalogue,
  onRecorded,
}: {
  gate: Gate;
  target: Target;
  catalogue: ModelCatalogue | undefined;
  onRecorded: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [model, setModel] = useState(catalogue?.defaultModel ?? '');
  const [text, setText] = useState(GUARDRAIL_SAMPLE_TEXT);

  // The catalogue arrives after first render, and changes with the key.
  const defaultModel = catalogue?.defaultModel ?? '';
  useEffect(() => {
    setModel((current) => (current === '' ? defaultModel : current));
  }, [defaultModel]);

  const hasKey = target.keyAlias !== null;
  const needsModel = gate.check === 'chat';
  const ready =
    hasKey &&
    (!needsModel || model.trim() !== '') &&
    (gate.id !== 'guardrail' || text.trim() !== '');

  function tryIt(): void {
    setBusy(true);
    setError(null);
    setOutcome(null);
    const finish = (): void => {
      setBusy(false);
      onRecorded();
    };
    const fail = (err: unknown): void => setError(asError(err));

    if (gate.check === 'burst') {
      api
        .burst({ ...target, count: 80 })
        .then((data) => setOutcome({ kind: 'burst', data }))
        .catch(fail)
        .finally(finish);
      return;
    }
    if (gate.check === 'probe-models') {
      api
        .probeModels({ ...target })
        .then((data) => setOutcome({ kind: 'probe', data }))
        .catch(fail)
        .finally(finish);
      return;
    }
    if (gate.check === 'list-models') {
      // The model list answers with the verdict only; the stored exchange has
      // the status and headers the card compares against.
      api
        .models(target)
        .then((res) => api.exchange(res.exchangeId))
        .then((exchange) => setOutcome({ kind: 'single', exchange }))
        .catch(fail)
        .finally(finish);
      return;
    }
    api
      .callSurface({
        ...target,
        surfaceId: 'chat.completions',
        body: {
          model: model.trim(),
          messages: [{ role: 'user', content: gate.id === 'guardrail' ? text : BUDGET_PROMPT }],
          max_tokens: 1,
        },
      })
      .then((exchange) => setOutcome({ kind: 'single', exchange }))
      .catch(fail)
      .finally(finish);
  }

  return (
    <Card title={gate.label} subtitle={gate.what}>
      <dl className="space-y-3 text-sm">
        <Row label="What the lab sends">{gate.sends}</Row>
        <Row label="A correct refusal">
          <span className="flex flex-wrap items-center gap-2">
            <span className="mono text-foreground">HTTP {gate.expectedStatus}</span>
            <Chip>{gate.expectedCode}</Chip>
            {gate.alsoAccepted?.map((code) => (
              <Chip key={code}>{code}</Chip>
            ))}
          </span>
          {gate.expectedNote !== undefined && (
            <span className="mt-1 block text-muted-foreground">{gate.expectedNote}</span>
          )}
        </Row>
        <Row label="The key needs">{gate.needs}</Row>
      </dl>

      {gate.caution !== undefined && (
        <Notice tone="warn" compact className="mt-4">
          {gate.caution}
        </Notice>
      )}

      {needsModel && (
        <div className="mt-4 grid gap-3">
          <ModelField
            id={`${gate.id}-model`}
            value={model}
            onChange={setModel}
            catalogue={catalogue}
          />
          {gate.id === 'guardrail' && (
            <Field
              label="Text to send"
              htmlFor="guardrail-text"
              hint="By default a made-up social security number, which a personal-data rule should block."
            >
              <Textarea
                id="guardrail-text"
                rows={2}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </Field>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <Button type="button" variant="outline" size="sm" onClick={tryIt} disabled={busy || !ready}>
          {busy ? <Spinner /> : <Play />}
          {busy ? 'Trying…' : 'Try it'}
        </Button>
        {gate.spends && <SpendNote />}
        {!hasKey && (
          <span className="text-xs text-muted-foreground">
            Pick a credential in the bar at the top first.
          </span>
        )}
      </div>

      <ErrorNotice
        error={error}
        title="The lab could not run this check"
        compact
        className="mt-3"
      />
      {outcome?.kind === 'burst' && <BurstResultView gate={gate} data={outcome.data} />}
      {outcome?.kind === 'probe' && <ProbeResultView gate={gate} data={outcome.data} />}
      {outcome?.kind === 'single' && <SingleResultView gate={gate} exchange={outcome.exchange} />}
    </Card>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 leading-relaxed text-foreground">{children}</dd>
    </div>
  );
}

function ModelField({
  id,
  value,
  onChange,
  catalogue,
}: {
  id: string;
  value: string;
  onChange: (model: string) => void;
  catalogue: ModelCatalogue | undefined;
}) {
  const models = catalogue?.models ?? [];
  if (models.length === 0) {
    return (
      <Field label="Model" htmlFor={id} hint="A model this key may use.">
        <Input
          id={id}
          className="mono"
          placeholder="bedrock-nova-micro"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
    );
  }
  return (
    <Field label="Model">
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label="Model" className="mono">
          <SelectValue placeholder="Pick a model" />
        </SelectTrigger>
        <SelectContent>
          {models.map((m) => (
            <SelectItem key={m.id} value={m.id} className="mono">
              {m.id}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

// ── Reading the answer ───────────────────────────────────────────────────────

interface Judgement {
  status: CheckStatusLike;
  label: string;
  explain: string;
}

function codeMatches(gate: Gate, verdict: Verdict): boolean {
  // A flat body (rate limit, IP, guardrail) may carry no separate code; then
  // the status and the verdict are the evidence.
  if (verdict.code === undefined) return true;
  return verdict.code === gate.expectedCode || (gate.alsoAccepted ?? []).includes(verdict.code);
}

/** Was the request refused, and refused the way the card says it should be? */
function judge(gate: Gate, status: number | null, verdict: Verdict): Judgement {
  if (verdict.kind === 'ok') {
    return {
      status: 'skip',
      label: 'Not refused',
      explain: `The request went through, so this limit did not apply. ${gate.needs}`,
    };
  }
  if (verdict.kind !== gate.expects) {
    return {
      status: 'warn',
      label: 'Refused by something else',
      explain:
        'The gateway refused the request before this limit was checked, so it says nothing about this limit. The reason is below.',
    };
  }
  if (status === gate.expectedStatus && codeMatches(gate, verdict)) {
    return {
      status: 'pass',
      label: 'Refused correctly',
      explain: `HTTP ${status}${verdict.code !== undefined ? `, ${verdict.code}` : ''}, as expected.`,
    };
  }
  return {
    status: 'fail',
    label: 'Refused, but not as expected',
    explain: `Expected HTTP ${gate.expectedStatus} ${gate.expectedCode}; got HTTP ${status ?? '—'}${
      verdict.code !== undefined ? ` ${verdict.code}` : ''
    }. A client cannot tell this refusal apart from others.`,
  };
}

function ResultBox({ children }: { children: ReactNode }) {
  return (
    <div className="mt-4 space-y-3 border-t border-border pt-4 animate-in fade-in-0">
      {children}
    </div>
  );
}

function JudgementLine({ judgement }: { judgement: Judgement }) {
  return (
    <div className="space-y-1.5">
      <StatusPill status={judgement.status} label={judgement.label} />
      <p className="text-sm leading-relaxed text-muted-foreground">{judgement.explain}</p>
    </div>
  );
}

function VerdictDetail({ status, verdict }: { status: number | null; verdict: Verdict }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="mono text-foreground">HTTP {status ?? '—'}</span>
      <VerdictPill kind={verdict.kind} />
      {verdict.code !== undefined && <Chip>{verdict.code}</Chip>}
      <span className="w-full text-muted-foreground">{verdict.detail}</span>
    </div>
  );
}

function SingleResultView({ gate, exchange }: { gate: Gate; exchange: LabExchange }) {
  const status = exchange.response?.status ?? null;
  const verdict = exchange.verdict;
  const judgement = judge(gate, status, verdict);
  const keyBudget = exchange.gateway.budget?.key;

  return (
    <ResultBox>
      <JudgementLine judgement={judgement} />
      <VerdictDetail status={status} verdict={verdict} />

      {gate.id === 'key-budget' && (
        <p className="text-sm text-muted-foreground">
          {keyBudget?.limit !== undefined ? (
            <>
              This key has spent{' '}
              <span className="mono text-foreground">${(keyBudget.spend ?? 0).toFixed(4)}</span> of
              its <span className="mono text-foreground">${keyBudget.limit.toFixed(2)}</span>{' '}
              budget.
            </>
          ) : (
            'The reply carried no key budget headers, so this key has no budget of its own.'
          )}
        </p>
      )}

      {gate.id === 'guardrail' && verdict.kind === 'guardrail' && (
        <p className="text-sm text-muted-foreground">
          Blocked by{' '}
          <span className="text-foreground">{verdict.guardrailName ?? 'an unnamed guardrail'}</span>
          {verdict.guardrailType !== undefined && <> ({verdict.guardrailType})</>}
          {verdict.guardrailStage === 'output' && ', on the model’s answer'}.
        </p>
      )}
      {gate.id === 'guardrail' && verdict.kind === 'ok' && (
        <p className="text-sm text-muted-foreground">
          {exchange.gateway.guardrailMs === 0
            ? 'The guardrail check took 0 ms: the organization has no guardrail rules to apply.'
            : 'The guardrails ran and none of them matched this text.'}
        </p>
      )}
    </ResultBox>
  );
}

function BurstResultView({ gate, data }: { gate: Gate; data: BurstResult }) {
  if (data.abandoned !== null) {
    return (
      <ResultBox>
        <StatusPill status="warn" label="Could not measure" />
        <p className="text-sm text-muted-foreground">{data.abandoned}</p>
      </ResultBox>
    );
  }
  const refused = data.firstRejectedAt !== null && data.verdict !== null;
  const status = refused ? (data.statuses[data.firstRejectedAt! - 1] ?? null) : null;
  return (
    <ResultBox>
      {refused ? (
        <JudgementLine judgement={judge(gate, status, data.verdict!)} />
      ) : (
        <JudgementLine
          judgement={{
            status: 'skip',
            label: 'Not refused',
            explain: `All ${data.attempted} requests went through in ${data.elapsedMs} ms. Either no per-minute limit is set, or it is higher than ${data.attempted}.`,
          }}
        />
      )}
      {refused && (
        <>
          <p className="text-sm text-muted-foreground">
            Refused at request {data.firstRejectedAt} of {data.attempted}, {data.elapsedMs} ms in
            {data.retryAfterSeconds !== null && `. Retry-After: ${data.retryAfterSeconds} s`}.
          </p>
          <VerdictDetail status={status} verdict={data.verdict!} />
        </>
      )}
    </ResultBox>
  );
}

function ProbeResultView({ gate, data }: { gate: Gate; data: ProbeResult }) {
  const correct = (r: ProbeResult['results'][number]): boolean =>
    r.verdict === gate.expects &&
    r.status === gate.expectedStatus &&
    (r.code === undefined ||
      r.code === gate.expectedCode ||
      (gate.alsoAccepted ?? []).includes(r.code));
  const hits = data.results.filter(correct).length;

  return (
    <ResultBox>
      <JudgementLine
        judgement={
          hits > 0
            ? {
                status: 'pass',
                label: 'Refused correctly',
                explain: `${hits} of ${data.results.length} models were refused with HTTP ${gate.expectedStatus} ${gate.expectedCode}.`,
              }
            : {
                status: 'skip',
                label: 'Not reached',
                explain: `None of the models was refused by this limit. ${gate.needs}`,
              }
        }
      />
      {data.results.length === 0 ? (
        <Empty>No models were tried.</Empty>
      ) : (
        <div className="overflow-hidden rounded-md border border-border">
          <Table className="table-fixed text-xs">
            <TableHeader className="bg-muted">
              <TableRow>
                <TableHead className="w-[30%]">Model</TableHead>
                <TableHead className="w-[12%]">HTTP</TableHead>
                <TableHead className="w-[26%]">Code</TableHead>
                <TableHead>What happened</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.results.map((r) => (
                <TableRow key={r.model} className={cn(correct(r) && 'bg-ok')}>
                  <TableCell className="mono truncate text-foreground" title={r.model}>
                    {r.model}
                  </TableCell>
                  <TableCell className="mono text-muted-foreground">{r.status ?? '—'}</TableCell>
                  <TableCell
                    className={cn(
                      'mono truncate',
                      correct(r) ? 'text-ok-foreground' : 'text-muted-foreground',
                    )}
                    title={r.code ?? r.verdict}
                  >
                    {r.code ?? r.verdict}
                  </TableCell>
                  <TableCell className="truncate text-muted-foreground" title={r.detail}>
                    {r.detail}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        A 404 means the gateway does not know that model at all, which is not this limit.
      </p>
    </ResultBox>
  );
}

// ── Creating a test key ──────────────────────────────────────────────────────

function TestKeyCard({
  target,
  managementKeys,
  onCreated,
  onRecorded,
}: {
  target: Target;
  managementKeys: LabKey[];
  onCreated: (alias: string) => void;
  onRecorded: () => void;
}) {
  const [mgmt, setMgmt] = useState(managementKeys[0]?.alias ?? '');
  const [name, setName] = useState('lab-limit-test');
  const [budget, setBudget] = useState('0.02');
  const [expires, setExpires] = useState('1');
  const [allowed, setAllowed] = useState('');
  const [ipList, setIpList] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<MintResult | null>(null);
  const [error, setError] = useState<Error | null>(null);

  function create(): void {
    setBusy(true);
    setError(null);
    setResult(null);
    const request: Record<string, unknown> = { name: name.trim() };
    const budgetNum = Number.parseFloat(budget);
    if (Number.isFinite(budgetNum) && budgetNum > 0) {
      request['budget_limit_usd'] = budgetNum;
      request['budget_period'] = 'daily';
    }
    const expiresNum = Number.parseInt(expires, 10);
    if (Number.isFinite(expiresNum) && expiresNum > 0) request['expires_in_days'] = expiresNum;
    const models = splitList(allowed);
    if (models.length > 0) request['allowed_models'] = models;
    const ips = splitList(ipList);
    if (ips.length > 0) request['ip_allow_list'] = ips;

    api
      .mintKey({ ...target, managementAlias: mgmt, request })
      .then((res) => {
        setResult(res);
        if (res.ok && res.key !== undefined) onCreated(res.key.alias);
      })
      .catch((err: unknown) => setError(asError(err)))
      .finally(() => {
        setBusy(false);
        onRecorded();
      });
  }

  return (
    <Card
      title="Create a test key"
      subtitle="For a limit none of your keys has. Set only the limit you want to test, then try its card above with the new key."
    >
      <Notice tone="warn" compact title="This creates a real API key in the gateway">
        The key is created in the organization of the management key you pick, and it stops working
        after the number of days you set. Use a test organization.
      </Notice>

      {managementKeys.length === 0 ? (
        <Notice tone="info" compact title="No management key is set up" className="mt-4">
          <p>
            Creating a key needs a management key (<span className="mono">cg-mk-…</span>). Add one
            as <span className="mono">TSLAB_MGMT_&lt;ALIAS&gt;=cg-mk-…</span> in{' '}
            <span className="mono">.env.local</span> and restart the engine, or add it on the
            Connect page as a management key.
          </p>
        </Notice>
      ) : (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Management key">
              <Select value={mgmt} onValueChange={setMgmt}>
                <SelectTrigger aria-label="Management key">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {managementKeys.map((k) => (
                    <SelectItem key={k.alias} value={k.alias}>
                      {k.alias}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Name" htmlFor="testkey-name">
              <Input id="testkey-name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field
              label="Daily budget (USD)"
              htmlFor="testkey-budget"
              hint="Small, so the Key budget card can run it out. Leave empty for none."
            >
              <Input
                id="testkey-budget"
                className="mono"
                inputMode="decimal"
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
              />
            </Field>
            <Field label="Stops working after (days)" htmlFor="testkey-expires">
              <Input
                id="testkey-expires"
                className="mono"
                inputMode="numeric"
                value={expires}
                onChange={(e) => setExpires(e.target.value)}
              />
            </Field>
            <Field
              label="Allowed models"
              htmlFor="testkey-models"
              hint="Comma separated. Leave empty to allow what the organization allows."
            >
              <Input
                id="testkey-models"
                className="mono"
                placeholder="bedrock-nova-micro"
                value={allowed}
                onChange={(e) => setAllowed(e.target.value)}
              />
            </Field>
            <Field
              label="IP allow list"
              htmlFor="testkey-ips"
              hint="Comma separated. To test the IP card, use a range this computer is not in."
            >
              <Input
                id="testkey-ips"
                className="mono"
                placeholder="203.0.113.0/24"
                value={ipList}
                onChange={(e) => setIpList(e.target.value)}
              />
            </Field>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={create}
              disabled={busy || name.trim().length === 0 || mgmt === ''}
            >
              {busy ? <Spinner /> : <KeyRound />}
              {busy ? 'Creating…' : 'Create test key'}
            </Button>
            <span className="text-xs text-muted-foreground">
              The new key is selected for this session. Its value never reaches this page.
            </span>
          </div>
        </>
      )}

      <ErrorNotice error={error} title="The key was not created" compact className="mt-3" />
      {result !== null && !result.ok && (
        <Notice tone="fail" compact title="The gateway refused to create the key" className="mt-3">
          {result.verdict?.detail ?? 'No reason was given.'}
        </Notice>
      )}
      {result?.ok === true && result.key !== undefined && (
        <Notice tone="ok" compact title="Test key created and selected" className="mt-3">
          <span className="mono">{result.key.alias}</span>{' '}
          <span className="mono text-muted-foreground">{result.key.masked}</span> is now the
          selected key. Try the cards above with it.
        </Notice>
      )}
    </Card>
  );
}

function splitList(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}
