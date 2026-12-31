import { Eye, FlaskConical, Play, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { canUseSurface, notAvailableFor, PROMPT_SURFACES, surfaceById } from '@tokenshield/client';
import type { AuthScheme, PromptResult } from '@tokenshield/client';

import { api, asError, runPrompts } from '../api';
import type { PromptCatalogue, PromptDryRun } from '../api';
import { useActiveGateway, useModelHint } from '../labContext';
import { cn } from '../lib/utils';
import { PageGuide } from '../components/PageGuide';
import { ModelListNote } from '../components/ModelListNote';
import {
  Button,
  Card,
  Checkbox,
  Chip,
  Empty,
  ErrorNotice,
  Field,
  Json,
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
} from '../components/ui';
import type { ModelCatalogue } from '../hooks/useModelCatalogue';

interface PromptLabProps {
  profileId: string;
  keyAlias: string | null;
  scheme: AuthScheme | undefined;
  onRecorded: () => void;
  catalogue: ModelCatalogue;
}

/** Selected by default: the two surfaces this page was built around. */
const DEFAULT_SURFACES = ['chat.completions', 'responses'];

/**
 * A surface's path, with the vendor named when it is not OpenAI-shaped. The
 * list comes from the engine, so a surface this build has no spec for still
 * gets a readable label rather than disappearing.
 */
function surfaceText(id: string): string {
  const spec = surfaceById(id);
  if (spec === undefined) return id;
  return spec.family === 'anthropic' ? `${spec.path} (Anthropic)` : spec.path;
}

export function PromptLab(props: PromptLabProps) {
  const [catalogue, setCatalogue] = useState<PromptCatalogue | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [surfaces, setSurfaces] = useState<string[]>(DEFAULT_SURFACES);
  const [model, setModel] = useState('');
  const [results, setResults] = useState<PromptResult[]>([]);
  const [dryRun, setDryRun] = useState<PromptDryRun | null>(null);
  const [running, setRunning] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let live = true;
    void api
      .promptCases()
      .then((c) => {
        if (!live) return;
        setCatalogue(c);
        setSelected(c.cases.map((x) => x.id));
      })
      .catch((e: unknown) => {
        if (live) setError(asError(e));
      });
    return () => {
      live = false;
    };
  }, []);

  // Whatever surfaces the engine says prompt testing covers. Older engines
  // that do not say fall back to the client's own list.
  const available: readonly string[] = catalogue?.surfaces ?? PROMPT_SURFACES;
  // An API the selected gateway does not have is switched off and not sent.
  const gateway = useActiveGateway();
  const modelHint = useModelHint();
  const chosenSurfaces = surfaces.filter((s) => available.includes(s) && canUseSurface(gateway, s));

  const models = props.catalogue.models;
  useEffect(() => {
    if (model === '' && models.length > 0) setModel(models[0]?.id ?? '');
  }, [models, model]);

  const chosen = useMemo(
    () => (catalogue?.cases ?? []).filter((c) => selected.includes(c.id)),
    [catalogue, selected],
  );

  // Shown before anything is sent. Every case here reaches a provider, so the
  // ceiling belongs on screen next to the button, not in a doc somewhere.
  const estimate = useMemo(
    () => ({
      calls: chosen.length * chosenSurfaces.length,
      tokens: chosen.reduce((sum, c) => sum + c.maxTokens * chosenSurfaces.length, 0),
    }),
    [chosen, chosenSurfaces.length],
  );

  const body = (): Record<string, unknown> => ({
    profileId: props.profileId,
    keyAlias: props.keyAlias,
    scheme: props.scheme,
    caseIds: selected,
    surfaces: chosenSurfaces,
    model,
  });

  const toggleCase = (id: string): void => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSurface = (id: string): void => {
    setSurfaces((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const preview = async (): Promise<void> => {
    setError(null);
    setResults([]);
    setPreviewing(true);
    try {
      setDryRun(await api.promptDryRun(body()));
    } catch (e: unknown) {
      setError(asError(e));
    } finally {
      setPreviewing(false);
    }
  };

  const run = async (): Promise<void> => {
    setError(null);
    setResults([]);
    setDryRun(null);
    setRunning(true);
    setProgress(null);
    const controller = new AbortController();
    abortRef.current = controller;
    let done = 0;
    await runPrompts(body(), {
      signal: controller.signal,
      onStart: (info) => setProgress({ done: 0, total: info.total }),
      onResult: (r) => {
        done += r.outcomes.length;
        setProgress((p) => (p === null ? p : { ...p, done }));
        setResults((prev) => [...prev, r]);
        props.onRecorded();
      },
      onDone: () => setRunning(false),
      onError: (err) => {
        setError(err);
        setRunning(false);
      },
    }).catch((e: unknown) => {
      if (!controller.signal.aborted) setError(asError(e));
      setRunning(false);
    });
    setRunning(false);
  };

  const stop = (): void => {
    abortRef.current?.abort();
    setRunning(false);
  };

  const passed = results.filter((r) => r.ok).length;
  const disagreed = results.filter((r) => !r.comparison.agrees).length;
  const allSelected = catalogue !== null && selected.length === catalogue.cases.length;

  return (
    <div className="space-y-5">
      <PageGuide
        purpose="Send the same prompt to Chat Completions and Responses, and check that both do the right thing and agree with each other."
        steps={[
          'Choose a model and tick the APIs you want to compare.',
          'Tick the prompts to send. The line under each one says what it is checking.',
          'Press Preview requests to see what would be sent. This is free, because nothing is sent.',
          'Press Run prompts. Each prompt goes to every API you ticked, so the number of calls is shown beside the button.',
          'Read Results. A prompt can fail on one API, or pass on both and still be marked surfaces disagree.',
        ]}
        goodLooksLike="Every prompt says behaved, and none says surfaces disagree."
      />

      <Card
        title="What to send"
        subtitle={
          catalogue !== null
            ? `Prompts tagged mcp use the lab's own test server, ${catalogue.mcpServerUrl}`
            : undefined
        }
        right={
          catalogue !== null ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => setSelected(allSelected ? [] : catalogue.cases.map((c) => c.id))}
            >
              {allSelected ? 'Clear all' : 'Select all'}
            </Button>
          ) : undefined
        }
      >
        <div className="grid gap-4 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <Field label="Model" hint={modelHint}>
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
            <ModelListNote
              empty={models.length === 0}
              error={props.catalogue.error}
              loading={props.catalogue.loading}
              onRetry={props.catalogue.reload}
            />
          </Field>

          <Field label="APIs">
            <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2">
              {available.map((s) => {
                const usable = canUseSurface(gateway, s);
                return (
                  <label
                    key={s}
                    htmlFor={`surface-${s}`}
                    className="flex items-center gap-2 text-xs text-muted-foreground"
                    title={usable ? undefined : notAvailableFor(gateway)}
                  >
                    <Checkbox
                      id={`surface-${s}`}
                      checked={usable && surfaces.includes(s)}
                      disabled={!usable}
                      onCheckedChange={() => toggleSurface(s)}
                    />
                    <code className={cn('mono', usable ? 'text-foreground' : 'opacity-50')}>
                      {surfaceText(s)}
                    </code>
                    {!usable && <span>{notAvailableFor(gateway)}</span>}
                  </label>
                );
              })}
            </div>
          </Field>
        </div>

        <div className="mt-4 space-y-1.5">
          {catalogue === null && error === null && <Loading>Loading prompt cases…</Loading>}
          {(catalogue?.cases ?? []).map((c) => (
            <label
              key={c.id}
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 transition-colors',
                selected.includes(c.id)
                  ? 'border-border bg-background/40 hover:border-ring/40'
                  : 'border-border/60 bg-transparent opacity-70 hover:opacity-100',
              )}
            >
              <Checkbox
                className="mt-0.5"
                checked={selected.includes(c.id)}
                onCheckedChange={() => toggleCase(c.id)}
              />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-foreground">{c.title}</span>
                  {c.useMcp && <Chip tone="alt">mcp</Chip>}
                  {c.tools !== 'none' && <Chip tone="info">{c.tools}</Chip>}
                  <Chip>max {c.maxTokens}</Chip>
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                  {c.why}
                </span>
                <span className="mono mt-1 block truncate text-2xs text-muted-foreground">
                  &ldquo;{c.prompt}&rdquo;
                </span>
              </span>
            </label>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void preview()}
            disabled={running || previewing || estimate.calls === 0}
          >
            {previewing ? <Spinner /> : <Eye />}
            Preview requests
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void run()}
            disabled={running || estimate.calls === 0 || props.keyAlias === null || model === ''}
          >
            {running ? <Spinner /> : <Play />}
            {running ? 'Running…' : 'Run prompts'}
          </Button>
          {running && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={stop}
              className="border-destructive/50 text-destructive-foreground hover:bg-destructive/15"
            >
              <Square />
              Stop
            </Button>
          )}
          <SpendNote>
            Uses real tokens: {estimate.calls} calls, at most {estimate.tokens.toLocaleString()}{' '}
            output tokens
          </SpendNote>
          {progress !== null && (
            <span className="mono text-xs text-muted-foreground">
              {progress.done} / {progress.total}
            </span>
          )}
        </div>

        {props.keyAlias === null && (
          <Notice tone="warn" compact title="No credential selected" className="mt-3">
            Pick one in the bar above to run prompts.
          </Notice>
        )}
        <ErrorNotice error={error} title="Run failed" compact className="mt-3" />
      </Card>

      {dryRun !== null && (
        <Card
          title="Preview — nothing was sent"
          subtitle={`${dryRun.estimate.calls} calls, at most ${dryRun.estimate.maxOutputTokens} output tokens`}
        >
          <p className="mb-3 text-xs text-muted-foreground">
            Exactly what each API would receive. The same prompt becomes quite different requests.
          </p>
          <div className="space-y-3">
            {dryRun.requests.map((r, i) => (
              <div key={`${r.caseId}-${r.surface}-${i}`}>
                <div className="mb-1 flex items-center gap-2 text-2xs text-muted-foreground">
                  <span className="text-foreground">{r.caseId}</span>
                  <Chip>{r.path}</Chip>
                </div>
                <Json value={r.body} />
              </div>
            ))}
          </div>
        </Card>
      )}

      {results.length > 0 && (
        <Card
          title="Results"
          right={
            <>
              <StatusPill
                status={passed === results.length ? 'pass' : 'fail'}
                label={`${passed} of ${results.length} behaved`}
              />
              {disagreed > 0 && (
                <StatusPill
                  status="warn"
                  label={`${disagreed} surface disagreement${disagreed === 1 ? '' : 's'}`}
                />
              )}
            </>
          }
        >
          <div className="space-y-3">
            {results.map((r) => (
              <div
                key={r.caseId}
                className="rounded-md border border-border bg-background/40 p-3 animate-in fade-in-0"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill status={r.ok ? 'pass' : 'fail'} label={r.ok ? 'behaved' : 'FAIL'} />
                  <span className="text-sm text-foreground">{r.title}</span>
                  {!r.comparison.agrees && <Chip tone="warn">surfaces disagree</Chip>}
                </div>

                {r.comparison.differences.length > 0 && (
                  <ul className="mt-2 list-disc space-y-0.5 pl-5">
                    {r.comparison.differences.map((d, i) => (
                      <li key={i} className="text-xs text-warn-foreground">
                        {d}
                      </li>
                    ))}
                  </ul>
                )}

                <div
                  className={cn(
                    'mt-3 grid gap-2 md:grid-cols-2',
                    r.outcomes.length > 2 && 'xl:grid-cols-3',
                  )}
                >
                  {r.outcomes.map((o) => (
                    <div
                      key={o.surface}
                      className="min-w-0 rounded-md border border-border bg-background p-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="mono text-2xs text-foreground">
                          {surfaceText(o.surface)}
                        </code>
                        <StatusPill status={o.ok ? 'pass' : 'fail'} />
                        <span className="mono ml-auto text-2xs text-muted-foreground">
                          {o.status ?? '—'} · {Math.round(o.totalMs)} ms
                        </span>
                      </div>

                      {/*
                        Two kinds of tool call, never merged. A blue chip is a
                        call handed BACK for the client to run; a violet one is
                        a tool the GATEWAY already ran. Showing them as one list
                        would erase the distinction the page exists to observe.
                      */}
                      {(o.toolCalls ?? []).length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1">
                          <span className="text-2xs text-muted-foreground">Yours to run:</span>
                          {(o.toolCalls ?? []).map((c, i) => (
                            <Chip key={i} tone="info">
                              {c.name}
                            </Chip>
                          ))}
                        </div>
                      )}

                      {(o.brokeredCalls ?? []).length > 0 && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          <span className="text-2xs text-muted-foreground">Gateway ran:</span>
                          {(o.brokeredCalls ?? []).map((c, i) => (
                            <Chip
                              key={i}
                              tone={c.error !== undefined ? 'fail' : 'alt'}
                              title={`${c.serverLabel} · ${c.argumentsText}${c.error !== undefined ? ' · failed' : ''}${c.truncated ? ' · output cut' : ''}`}
                            >
                              {c.name}
                              {c.error !== undefined && ' ✕'}
                              {c.truncated && ' ✂'}
                            </Chip>
                          ))}
                        </div>
                      )}

                      {(o.offeredTools ?? []).length > 0 && (
                        <details className="mt-1.5">
                          <summary className="cursor-pointer select-none text-2xs text-muted-foreground hover:text-foreground">
                            {(o.offeredTools ?? []).length} tools offered to the model
                          </summary>
                          <div className="mono mt-1 text-xs leading-relaxed text-muted-foreground">
                            {(o.offeredTools ?? []).join(', ')}
                          </div>
                          <p className="mt-1 text-xs leading-snug text-muted-foreground">
                            A blocked tool is absent from this list rather than refused — so this is
                            where a BLOCK policy is proved, not in the answer text.
                          </p>
                        </details>
                      )}

                      {(o.mcpIssues ?? []).length > 0 && (
                        <ul className="mt-2 space-y-0.5 border-t border-border pt-2">
                          {(o.mcpIssues ?? []).map((issue, i) => (
                            <li key={i} className="text-xs leading-snug text-warn-foreground">
                              <span className="mono">{issue.kind}</span> —{' '}
                              <span className="text-foreground">{issue.detail}</span>
                            </li>
                          ))}
                        </ul>
                      )}

                      {o.text.trim().length > 0 ? (
                        <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-foreground">
                          {o.text.length > 400 ? `${o.text.slice(0, 400)}…` : o.text}
                        </p>
                      ) : (
                        <p className="mt-2 text-xs italic text-muted-foreground">
                          {(o.toolCalls ?? []).length > 0
                            ? 'No text — tool call only'
                            : (o.brokeredCalls ?? []).length > 0
                              ? 'No text — the gateway ran a tool and the model said nothing'
                              : 'No text'}
                        </p>
                      )}

                      {o.failures.length > 0 && (
                        <ul className="mt-2 space-y-0.5">
                          {o.failures.map((f, i) => (
                            <li key={i} className="text-2xs text-fail-foreground">
                              {f}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {results.length === 0 && dryRun === null && !running && catalogue !== null && (
        <Empty icon={FlaskConical}>
          Pick prompts and press <strong className="font-medium">Preview requests</strong> to see
          exactly what each API would receive, or{' '}
          <strong className="font-medium">Run prompts</strong> to send them.
        </Empty>
      )}
    </div>
  );
}
