import { Send } from 'lucide-react';
import { useState } from 'react';

import { readOutput, readUsage, SURFACES } from '@tokenshield/client';
import type { AuthScheme } from '@tokenshield/client';

import { api, asError } from '../api';
import type { LabExchange } from '../api';
import { ExchangeDetail } from '../components/ExchangeDetail';
import { PageGuide } from '../components/PageGuide';
import { RequestComposer, surfaceLabel } from '../components/RequestComposer';
import {
  Button,
  Card,
  Empty,
  ErrorNotice,
  SpendNote,
  Spinner,
  Stat,
  VerdictPill,
} from '../components/ui';
import { useComposer } from '../hooks/useComposer';
import type { ModelCatalogue } from '../hooks/useModelCatalogue';

interface PlaygroundProps {
  profileId: string;
  keyAlias: string | null;
  scheme: AuthScheme;
  onRecorded: () => void;
  catalogue: ModelCatalogue;
}

export function Playground(props: PlaygroundProps) {
  const target = { profileId: props.profileId, keyAlias: props.keyAlias, scheme: props.scheme };
  const composer = useComposer({
    surfaces: SURFACES,
    initialSurfaceId: 'chat.completions',
    models: props.catalogue.models,
    modelsError: props.catalogue.error,
    modelsLoading: props.catalogue.loading,
    reloadModels: props.catalogue.reload,
  });

  const [sending, setSending] = useState(false);
  const [exchange, setExchange] = useState<LabExchange | null>(null);
  const [sendError, setSendError] = useState<Error | null>(null);

  function send(): void {
    if (!composer.parsed.ok || composer.missingModel || sending) return;
    setSending(true);
    setSendError(null);
    api
      .callSurface({ ...target, surfaceId: composer.surface.id, body: composer.parsed.value })
      .then((ex) => setExchange(ex))
      .catch((err: unknown) => setSendError(asError(err)))
      .finally(() => {
        setSending(false);
        props.onRecorded();
      });
  }

  const output = exchange !== null ? readOutput(exchange.surface, exchange.response?.body) : null;
  const usage = exchange !== null ? readUsage(exchange.response?.body) : undefined;

  return (
    <div className="space-y-5">
      <PageGuide
        purpose="Send one request to the gateway and see exactly what comes back. Use it to try an idea or reproduce a problem."
        steps={[
          'Under API to call, choose the API, then a model, and type a prompt.',
          'To test a tricky case, click one of the probes. It changes the request body for you and says what should happen.',
          'Check the request body. You can edit it, and it is sent exactly as written.',
          'Press Send. The answer, or the reason it failed, appears under Result.',
          'Look under Exchange for the full request, response and usage record. You can copy the request as curl from there.',
        ]}
        goodLooksLike="Result shows ok with the model's answer and a token count. If the request was meant to be refused, it names the reason, such as budget or guardrail."
      />

      <div className="grid gap-5 xl:grid-cols-2">
        <RequestComposer
          composer={composer}
          surfaces={SURFACES}
          showProbes
          actions={
            <Button
              type="button"
              onClick={send}
              disabled={sending || !composer.parsed.ok || composer.missingModel}
            >
              {sending ? <Spinner /> : <Send />}
              {sending ? 'Sending…' : `Send to ${surfaceLabel(composer.surface)}`}
            </Button>
          }
          onSubmit={send}
          sendHint={<SpendNote />}
        />

        <div className="min-w-0 space-y-5">
          <Card
            title="Result"
            subtitle={
              exchange !== null
                ? `${exchange.profileLabel} · ${exchange.surface} · ${exchange.timings.totalMs} ms`
                : 'Nothing sent yet'
            }
            right={exchange !== null ? <VerdictPill kind={exchange.verdict.kind} /> : undefined}
          >
            <ErrorNotice error={sendError} title="Could not send" className="mb-3" />
            {exchange === null ? (
              sending ? (
                <Empty>
                  <span className="inline-flex items-center gap-2">
                    <Spinner /> Waiting for the gateway…
                  </span>
                </Empty>
              ) : (
                <Empty icon={Send}>
                  Send a request to see the response, the verdict and the full exchange.
                </Empty>
              )
            ) : (
              <div className="space-y-3 animate-in fade-in-0">
                <div className="rounded-md border border-border bg-background/40 p-3">
                  <div className="text-2xs text-muted-foreground">
                    {exchange.verdict.kind === 'ok' ? 'Output' : 'Why it failed'}
                  </div>
                  {exchange.verdict.kind === 'ok' ? (
                    output?.text !== undefined ? (
                      <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                        {output.text}
                      </p>
                    ) : (
                      <p className="mono mt-1 text-sm text-foreground">
                        {output?.note ?? 'Succeeded, but no readable output for this surface.'}
                      </p>
                    )
                  ) : (
                    <p className="mt-1 text-sm leading-relaxed text-foreground">
                      {exchange.verdict.detail}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Stat label="Envelope" value={exchange.verdict.envelope} />
                  <Stat label="Code" value={exchange.verdict.code ?? '—'} />
                  <Stat label="Finish" value={output?.finishReason ?? '—'} />
                  <Stat
                    label="Tokens in / out"
                    value={
                      usage !== undefined ? `${usage.input ?? '?'} / ${usage.output ?? '?'}` : '—'
                    }
                  />
                </div>

                {output?.note !== undefined && output.text !== undefined && (
                  <p className="text-xs text-warn-foreground">{output.note}</p>
                )}
              </div>
            )}
          </Card>

          {exchange !== null && (
            <Card title="Exchange" subtitle="Everything the gateway sent back" flush>
              <ExchangeDetail exchange={exchange} inCard />
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
