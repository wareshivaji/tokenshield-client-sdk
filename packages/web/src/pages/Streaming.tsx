import { Activity, Play, Square } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';

import { cn } from '../lib/utils';

import {
  analyseStream,
  checkResponsesLifecycle,
  gapMs,
  readStreamDelta,
  STREAMING_SURFACES,
  withStreaming,
} from '@tokenshield/client';
import type { AuthScheme, StreamChunk, SurfaceSpec } from '@tokenshield/client';

import { api, asError } from '../api';
import type { LabExchange } from '../api';
import { ExchangeDetail } from '../components/ExchangeDetail';
import { PageGuide } from '../components/PageGuide';
import { RequestComposer } from '../components/RequestComposer';
import {
  Button,
  Card,
  Checkbox,
  Chip,
  Empty,
  ErrorNotice,
  Notice,
  SpendNote,
  Spinner,
  Stat,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  VerdictPill,
} from '../components/ui';
import { useComposer } from '../hooks/useComposer';
import type { ModelCatalogue } from '../hooks/useModelCatalogue';

interface StreamingProps {
  profileId: string;
  keyAlias: string | null;
  scheme: AuthScheme | undefined;
  onRecorded: () => void;
  catalogue: ModelCatalogue;
}

/**
 * How each surface says "the stream is finished". Only chat completions sends
 * the `[DONE]` sentinel; Responses ends with `response.completed` and the
 * Anthropic Messages API with `message_stop`. Saying "no [DONE]" as if it were
 * a fault on those two would be wrong.
 */
function terminationNote(surfaceId: string, family: string, sawDone: boolean): string {
  if (sawDone) return 'Terminated with [DONE].';
  if (surfaceId === 'responses') {
    return 'No [DONE] sentinel — expected on Responses, which ends with response.completed instead.';
  }
  if (family === 'anthropic') {
    return 'No [DONE] sentinel — expected on the Anthropic Messages API, which ends with a message_stop event instead.';
  }
  return 'No [DONE] sentinel seen.';
}

export function Streaming(props: StreamingProps) {
  const target = { profileId: props.profileId, keyAlias: props.keyAlias, scheme: props.scheme };
  const [includeUsage, setIncludeUsage] = useState(true);

  const transform = useCallback(
    (surface: SurfaceSpec, body: unknown) => withStreaming(surface, body, includeUsage),
    [includeUsage],
  );

  const composer = useComposer({
    surfaces: STREAMING_SURFACES,
    initialSurfaceId: 'chat.completions',
    initialPrompt: 'Count from 1 to 20, one number per line.',
    transform,
    models: props.catalogue.models,
    modelsError: props.catalogue.error,
    modelsLoading: props.catalogue.loading,
    reloadModels: props.catalogue.reload,
  });

  const [live, setLive] = useState<StreamChunk[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [exchange, setExchange] = useState<LabExchange | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const start = useCallback(() => {
    if (!composer.parsed.ok || composer.missingModel || abortRef.current !== null) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setLive([]);
    setExchange(null);
    setError(null);
    setStreaming(true);

    void api
      .streamSurface(
        {
          ...target,
          surfaceId: composer.surface.id,
          body: composer.parsed.value,
        },
        {
          onChunk: (chunk) => setLive((prev) => [...prev, chunk]),
          onDone: (ex) => setExchange(ex),
          onError: (err) => setError(err),
          signal: controller.signal,
        },
      )
      .catch((err: unknown) => {
        // An abort is a deliberate outcome, not a failure to report as one.
        if (controller.signal.aborted) return;
        setError(asError(err));
      })
      .finally(() => {
        setStreaming(false);
        abortRef.current = null;
        props.onRecorded();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composer.parsed, composer.surface, props.profileId, props.keyAlias, props.scheme]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    setStreaming(false);
  }, []);

  // Analyse whatever we have: the finished record if it arrived, the live
  // frames otherwise, so the timeline is populated mid-stream too.
  const chunks = exchange?.response?.chunks ?? live;
  const analysis = useMemo(
    () => analyseStream(composer.surface.id, chunks),
    [composer.surface.id, chunks],
  );

  // A failure the gateway reported inside a stream that had already opened
  // with 200 - a frame, not a status. Read loosely so a client build without
  // the field simply shows nothing.
  const streamError = (analysis as { error?: { message: string; code?: string; seq: number } })
    .error;

  // Responses has a fixed lifecycle: created -> in_progress ->
  // output_item.added -> (MCP events) -> completed, all sharing one response id.
  // Mined from LiteLLM's own regression test; `response.in_progress` was the
  // one we had never looked for. Only meaningful on this surface.
  const lifecycle = useMemo(
    () => (composer.surface.id === 'responses' ? checkResponsesLifecycle(chunks) : null),
    [composer.surface.id, chunks],
  );

  return (
    <div className="space-y-5">
      <PageGuide
        purpose="Watch a reply arrive piece by piece, the way a chat app receives it. Use it to find slow starts, pauses and badly formed pieces."
        steps={[
          'Choose the API and a model. The prompt already asks for a long enough answer to watch.',
          'Press Stream. The text appears under Live output as it arrives.',
          'Read Timing. First text is how long a user waits before seeing anything, and Longest gap is the worst pause.',
          'Read Conformance if it appears. It lists pieces that a strict client could reject, even when the text looks fine.',
          'To test a cancelled reply, press Stop while it is still running. What had arrived is kept.',
        ]}
        goodLooksLike="Text arrives steadily, there is a finish reason and a token count, and no Conformance card appears."
      />

      <div className="grid gap-5 xl:grid-cols-2">
        <RequestComposer
          composer={composer}
          surfaces={STREAMING_SURFACES}
          extraControls={
            <label
              htmlFor="include-usage"
              className={cn(
                'flex items-start gap-2 text-xs text-muted-foreground',
                composer.surface.id !== 'chat.completions' && 'opacity-60',
              )}
            >
              <Checkbox
                id="include-usage"
                className="mt-px"
                checked={includeUsage}
                onCheckedChange={(v) => setIncludeUsage(v === true)}
              />
              <span>
                <span className="mono text-foreground">stream_options.include_usage</span> — ask for
                token counts in the final frame. Chat completions only; the other surfaces report
                usage on their own.
              </span>
            </label>
          }
          actions={
            <>
              <Button
                type="button"
                onClick={start}
                disabled={streaming || !composer.parsed.ok || composer.missingModel}
              >
                {streaming ? <Spinner /> : <Play />}
                {streaming ? 'Streaming…' : 'Stream'}
              </Button>
              {streaming && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={stop}
                  className="border-destructive/50 text-destructive-foreground hover:bg-destructive/15"
                >
                  <Square />
                  Stop
                </Button>
              )}
            </>
          }
          onSubmit={start}
          sendHint={<SpendNote />}
        />

        <div className="min-w-0 space-y-5">
          <Card
            title="Live output"
            subtitle={
              streaming
                ? `${live.length} frame${live.length === 1 ? '' : 's'} so far`
                : exchange !== null
                  ? `${analysis.chunkCount} frames · ${analysis.textChunks} carried text`
                  : 'Nothing streamed yet'
            }
            right={
              exchange !== null ? (
                <VerdictPill kind={exchange.verdict.kind} />
              ) : streaming ? (
                <StatusPill status="warn" label="streaming" />
              ) : undefined
            }
          >
            <ErrorNotice error={error} title="The stream failed" className="mb-3" />
            {chunks.length === 0 && !streaming ? (
              error === null && <Empty icon={Activity}>Press Stream to watch frames arrive.</Empty>
            ) : (
              <>
                <pre
                  aria-live="polite"
                  className="mono max-h-60 min-h-24 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-background p-3 text-sm leading-relaxed text-foreground"
                >
                  {analysis.text.length > 0 ? (
                    analysis.text
                  ) : (
                    <span className="text-muted-foreground">
                      {streaming ? 'Waiting for text…' : '—'}
                    </span>
                  )}
                  {streaming && (
                    <span className="animate-pulse text-primary motion-reduce:animate-none">▋</span>
                  )}
                </pre>
                {streamError !== undefined && (
                  <Notice
                    tone="fail"
                    compact
                    title="The stream failed after it started"
                    className="mt-3"
                  >
                    <p>
                      Frame #{streamError.seq}: {streamError.message}
                      {streamError.code !== undefined && (
                        <>
                          {' '}
                          <span className="mono text-muted-foreground">({streamError.code})</span>
                        </>
                      )}
                    </p>
                    <p className="text-muted-foreground">
                      The status had already been sent as 200, so this frame is the only place the
                      failure shows. A client that checks only the status reads it as a success.
                    </p>
                  </Notice>
                )}
                {exchange?.transportError !== undefined && (
                  <Notice tone="warn" compact className="mt-3">
                    {exchange.transportError}
                  </Notice>
                )}
              </>
            )}
          </Card>

          {chunks.length > 0 && (
            <Card title="Timing" subtitle="When frames arrived, and where the stalls were">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="First frame" value={ms(analysis.firstChunkMs)} />
                <Stat label="First text" value={ms(analysis.firstTextMs)} />
                <Stat label="Last frame" value={ms(analysis.lastChunkMs)} />
                <Stat label="Longest gap" value={`${analysis.maxGapMs} ms`} />
                <Stat label="Mean gap" value={`${analysis.meanGapMs} ms`} />
                <Stat label="Frames" value={String(analysis.chunkCount)} />
                <Stat label="Finish" value={analysis.finishReason ?? '—'} />
                <Stat
                  label="Tokens in / out"
                  value={
                    analysis.usage !== undefined
                      ? `${analysis.usage.input ?? '?'} / ${analysis.usage.output ?? '?'}`
                      : '—'
                  }
                />
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                {terminationNote(composer.surface.id, composer.surface.family, analysis.sawDone)}
              </p>
            </Card>
          )}

          {lifecycle !== null && chunks.length > 0 && !lifecycle.ok && (
            <Card
              title="Lifecycle"
              subtitle="The Responses event contract: fixed order, one response id"
            >
              <ul className="space-y-1.5 text-xs">
                {lifecycle.missing.map((m: string) => (
                  <li
                    key={m}
                    className="flex items-center gap-2 rounded-md border border-border bg-background/40 px-3 py-1.5"
                  >
                    <Chip tone="fail">missing</Chip>
                    <span className="text-foreground">
                      <code className="mono">{m}</code> never arrived
                    </span>
                  </li>
                ))}
                {lifecycle.problems.map((p: string, i: number) => (
                  <li
                    key={i}
                    className="flex items-center gap-2 rounded-md border border-border bg-background/40 px-3 py-1.5"
                  >
                    <Chip tone="warn">order</Chip>
                    <span className="text-foreground">{p}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                Events seen: {lifecycle.seen.length === 0 ? '—' : lifecycle.seen.join(' → ')}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                This check is deliberately{' '}
                <strong className="font-medium">stricter than LiteLLM&rsquo;s</strong>, which
                tolerates several <code className="mono">response.created</code> /{' '}
                <code className="mono">completed</code> pairs with different ids in one stream. That
                is not the shape a Responses stream is defined to have, and a client tracking one
                response id breaks on it.
              </p>
            </Card>
          )}

          {lifecycle !== null && chunks.length > 0 && lifecycle.ok && (
            <Notice tone="ok" compact title="Lifecycle conformant">
              {lifecycle.seen.length} event types, one response id (
              <code className="mono">{lifecycle.responseIds[0] ?? '—'}</code>).
            </Notice>
          )}

          {analysis.anomalies.length > 0 && (
            <Card
              title="Conformance"
              subtitle="Things a strict client would trip over, even when the text is fine"
              right={<Chip tone="warn">{analysis.anomalies.length}</Chip>}
            >
              <ul className="space-y-1.5 text-xs">
                {analysis.anomalies.slice(0, 24).map((a, i) => (
                  <li
                    key={`${a.seq}-${i}`}
                    className="flex items-start gap-2 rounded-md border border-border bg-background/40 px-3 py-1.5"
                  >
                    <Chip tone="warn" className="min-w-12 justify-center">
                      {a.seq === -1 ? 'stream' : `#${a.seq}`}
                    </Chip>
                    <span className="text-foreground">{a.issue}</span>
                  </li>
                ))}
              </ul>
              {analysis.anomalies.length > 24 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  and {analysis.anomalies.length - 24} more of the same kinds
                </p>
              )}
            </Card>
          )}

          {analysis.mcpCalls.length > 0 && (
            <Card
              title="Tools the gateway ran for you"
              subtitle="mcp_tool_call frames — the only client-visible account of brokered work"
              flush
            >
              <Table className="table-fixed text-xs">
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead>Tool</TableHead>
                    <TableHead>Server</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Duration</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {analysis.mcpCalls.map((c, i) => (
                    <TableRow key={`${c.server}-${c.tool}-${i}`}>
                      <TableCell className="mono truncate text-alt-foreground">{c.tool}</TableCell>
                      <TableCell className="truncate text-muted-foreground">{c.server}</TableCell>
                      <TableCell
                        className={cn(
                          'mono',
                          c.status === 'error'
                            ? 'text-fail-foreground'
                            : c.status === 'running'
                              ? 'text-warn-foreground'
                              : 'text-foreground',
                        )}
                      >
                        {c.status}
                        {c.status === 'running' && ' (never completed)'}
                      </TableCell>
                      <TableCell className="mono text-muted-foreground">
                        {c.durationMs !== undefined ? `${c.durationMs} ms` : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          )}

          {chunks.length > 0 && <ChunkTimeline surfaceId={composer.surface.id} chunks={chunks} />}

          {exchange !== null && (
            <Card title="Exchange" subtitle="Headers, request and the recorded stream" flush>
              <ExchangeDetail exchange={exchange} inCard />
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function ms(value: number | undefined): string {
  return value === undefined ? '—' : `${value} ms`;
}

/**
 * Frame-by-frame, with an inline bar per inter-frame gap. A stall shows up as a
 * long bar, which is far easier to spot than scanning a column of numbers.
 */
function ChunkTimeline({
  surfaceId,
  chunks,
}: {
  surfaceId: string;
  chunks: readonly StreamChunk[];
}) {
  const maxGap = useMemo(() => {
    let max = 1;
    for (let i = 1; i < chunks.length; i++) {
      const gap = gapMs(chunks[i]?.t ?? 0, chunks[i - 1]?.t ?? 0);
      if (gap > max) max = gap;
    }
    return max;
  }, [chunks]);

  return (
    <Card title="Frame timeline" subtitle={`${chunks.length} frames, newest last`} flush>
      <div className="max-h-96 overflow-auto">
        <Table className="table-fixed text-xs">
          <TableHeader className="sticky top-0 z-10 bg-card">
            <TableRow>
              <TableHead className="w-14">#</TableHead>
              <TableHead className="w-20">At (ms)</TableHead>
              <TableHead className="w-32">Gap (ms)</TableHead>
              <TableHead className="w-44">Event</TableHead>
              <TableHead>Delta</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {chunks.map((chunk, i) => {
              const gap = i === 0 ? 0 : gapMs(chunk.t, chunks[i - 1]?.t ?? 0);
              const delta = readStreamDelta(surfaceId, chunk);
              const label = chunk.done === true ? '[DONE]' : (chunk.event ?? '—');
              return (
                <TableRow key={chunk.seq}>
                  <TableCell className="mono text-muted-foreground">{chunk.seq}</TableCell>
                  <TableCell className="mono text-muted-foreground">{chunk.t}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <div
                        className="h-1.5 shrink-0 rounded-full bg-primary/70"
                        style={{ width: `${Math.max(2, (gap / maxGap) * 60)}px` }}
                      />
                      <span className="mono text-muted-foreground">{gap}</span>
                    </div>
                  </TableCell>
                  <TableCell className="mono truncate text-muted-foreground">
                    {chunk.comment === true ? ': comment' : label}
                    {chunk.incomplete === true && (
                      <Chip tone="fail" className="ml-1">
                        cut
                      </Chip>
                    )}
                    {chunk.parsed === undefined &&
                      chunk.done !== true &&
                      chunk.comment !== true && (
                        <Chip tone="warn" className="ml-1">
                          unparsed
                        </Chip>
                      )}
                  </TableCell>
                  <TableCell className="mono truncate text-foreground">
                    {delta !== undefined ? (
                      JSON.stringify(delta)
                    ) : (
                      <span className="text-muted-foreground">{chunk.raw.slice(0, 80) || '—'}</span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </Card>
  );
}
