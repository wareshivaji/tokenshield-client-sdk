import { MessagesSquare, RotateCcw, Send } from 'lucide-react';
import { useContext, useEffect, useState } from 'react';

import {
  readOutput,
  readUsage,
  SEND_CLIENTS,
  sendClientLabel,
  sendClientsFor,
  sentWithText,
  supportsConversation,
  SURFACES,
  withConversation,
} from '@tokenshield/client';
import type { AuthScheme, ConversationTurn, SendClientId } from '@tokenshield/client';

import { api, asError } from '../api';
import type { LabExchange } from '../api';
import { LabConfigContext, useActiveGateway } from '../labContext';
import { ExchangeDetail } from '../components/ExchangeDetail';
import { PageGuide } from '../components/PageGuide';
import { RequestComposer, surfaceLabel } from '../components/RequestComposer';
import {
  Button,
  Card,
  Checkbox,
  Empty,
  ErrorNotice,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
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
  scheme: AuthScheme | undefined;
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

  // Send with: raw HTTP (today's path) unless an installed SDK is picked. The
  // OpenAI SDKs send Chat Completions and Responses, the Anthropic SDKs send
  // Messages; a pick that does not fit the API in use falls back to raw.
  const installed = useContext(LabConfigContext)?.sdkVersions;
  const offered = sendClientsFor(composer.surface.id, installed);
  const [client, setClient] = useState<SendClientId>('raw');
  const sendWith: SendClientId = offered.some((c) => c.id === client) ? client : 'raw';
  // Why the list is switched off, said on hover where the list is.
  const sendWithNote =
    offered.length > 1
      ? 'Raw HTTP sends exactly the body below. An SDK sends it the way that SDK does.'
      : SEND_CLIENTS.some((c) => c.surfaces?.includes(composer.surface.id))
        ? 'No SDK for this API is installed where the engine runs, so it is sent as raw HTTP.'
        : 'Only raw HTTP can send this API.';
  /** What the last send asked for, to say so when an older engine sent it raw anyway. */
  const [askedClient, setAskedClient] = useState<SendClientId>('raw');
  const gateway = useActiveGateway();

  // Conversation: off by default, and off means nothing below changes a send.
  const [conversationOn, setConversationOn] = useState(false);
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [sessionId, setSessionId] = useState(newSessionId);
  const canConverse = supportsConversation(composer.surface.id);
  const conversing = conversationOn && canConverse;

  function newConversation(): void {
    setTurns([]);
    setSessionId(newSessionId());
  }

  // A new API, key or target starts a new conversation. A new model does not.
  useEffect(() => {
    newConversation();
  }, [composer.surface.id, props.keyAlias, props.profileId]);

  function send(): void {
    if (!composer.parsed.ok || composer.missingModel || sending) return;
    setSending(true);
    setSendError(null);
    const surfaceId = composer.surface.id;
    const asked = composer.prompt;
    const body = conversing
      ? withConversation(surfaceId, composer.parsed.value, turns)
      : composer.parsed.value;
    const asking = sendWith;
    api
      .callSurface({
        ...target,
        surfaceId,
        body,
        ...(conversing ? { sessionId } : {}),
        ...(asking !== 'raw' ? { client: asking } : {}),
      })
      .then((ex) => {
        setAskedClient(asking);
        setExchange(ex);
        // Only a call that worked and has answer text joins the conversation.
        const answer = readOutput(ex.surface, ex.response?.body).text;
        if (
          conversing &&
          ex.verdict.kind === 'ok' &&
          answer !== undefined &&
          answer.trim() !== ''
        ) {
          setTurns((t) => [...t, { user: asked, assistant: answer }]);
          composer.setPrompt('');
        }
      })
      .catch((err: unknown) => setSendError(asError(err)))
      .finally(() => {
        setSending(false);
        props.onRecorded();
      });
  }

  const output = exchange !== null ? readOutput(exchange.surface, exchange.response?.body) : null;
  const usage = exchange !== null ? readUsage(exchange.response?.body) : undefined;
  const sentWith = exchange !== null ? sentWithText(exchange.client, exchange.clientVersion) : null;
  const sentRawInstead =
    exchange !== null &&
    askedClient !== 'raw' &&
    (exchange.client === undefined || exchange.client === 'raw');
  // Another kind of gateway may have nowhere to put the conversation id.
  const noSessionHeader =
    !gateway.isTokenShield && gateway.kind !== undefined && gateway.kind.sessionHeader === null;

  return (
    <div className="space-y-5">
      <PageGuide
        purpose="Send one request to the gateway and see exactly what comes back. Use it to try an idea or reproduce a problem."
        steps={[
          'Under API to call, choose the API, then a model, and type a prompt.',
          'To test a tricky case, click one of the probes. It changes the request body for you and says what should happen.',
          'Check the request body. You can edit it, and it is sent exactly as written.',
          'Press Send. The answer, or the reason it failed, appears under Result. To see what a real SDK sends, pick it in the list next to Send first.',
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
            <>
              <Button
                type="button"
                onClick={send}
                disabled={sending || !composer.parsed.ok || composer.missingModel}
              >
                {sending ? <Spinner /> : <Send />}
                {sending ? 'Sending…' : `Send to ${surfaceLabel(composer.surface)}`}
              </Button>
              <span
                className="flex items-center gap-2 text-xs text-muted-foreground"
                title={sendWithNote}
              >
                with
                <Select
                  value={sendWith}
                  onValueChange={(v) => setClient(v as SendClientId)}
                  disabled={offered.length < 2}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-auto gap-1.5 text-xs"
                    aria-label="Send with"
                    title={sendWithNote}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {offered.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </span>
            </>
          }
          onSubmit={send}
          sendHint={<SpendNote />}
          extraControls={
            canConverse ? (
              <label
                htmlFor="playground-conversation"
                className="flex items-center gap-2 text-xs text-muted-foreground"
              >
                <Checkbox
                  id="playground-conversation"
                  checked={conversationOn}
                  onCheckedChange={(v) => setConversationOn(v === true)}
                />
                <span>
                  <span className="text-foreground">Conversation</span> — each send includes the
                  earlier prompts and answers, under one session id.
                </span>
              </label>
            ) : undefined
          }
        />

        <div className="min-w-0 space-y-5">
          {conversing && (
            <Card
              title="Conversation"
              subtitle={`${turns.length} ${turns.length === 1 ? 'turn' : 'turns'} · session ${sessionId}${noSessionHeader ? ` (not sent: ${gateway.label} has no session header)` : ''}`}
              right={
                <Button type="button" variant="outline" size="sm" onClick={newConversation}>
                  <RotateCcw />
                  New conversation
                </Button>
              }
            >
              {turns.length === 0 ? (
                <Empty icon={MessagesSquare}>
                  Send a prompt to start. Each answer is added here and sent with the next prompt.
                </Empty>
              ) : (
                <ol className="max-h-72 space-y-2 overflow-auto">
                  {turns.map((t, i) => (
                    <li key={i} className="space-y-1.5">
                      <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-md bg-primary/15 px-3 py-2 text-sm text-foreground">
                        {t.user}
                      </p>
                      <p className="w-fit max-w-[85%] whitespace-pre-wrap rounded-md border border-border bg-background/40 px-3 py-2 text-sm text-foreground">
                        {t.assistant}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          )}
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
                {sentWith !== null && <p className="text-xs text-muted-foreground">{sentWith}</p>}
                {sentRawInstead && (
                  <p className="text-xs text-warn-foreground">
                    Sent as raw HTTP: this engine cannot send with {sendClientLabel(askedClient)}{' '}
                    yet.
                  </p>
                )}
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

/** One id per conversation, sent as X-Session-Id. */
function newSessionId(): string {
  return `lab-${crypto.randomUUID()}`;
}
