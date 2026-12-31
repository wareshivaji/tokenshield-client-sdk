import { ChevronRight, ListTree, Network, PlugZap, Play, Server, Wrench } from 'lucide-react';
import { useState } from 'react';

import { tallyPolicies, TOOL_PRESETS } from '@tokenshield/client';
import type { McpPolicy, McpTool } from '@tokenshield/client';
import type { AuthScheme, ModelInfo, ToolTurn } from '@tokenshield/client';

import { canUse, notAvailableFor } from '@tokenshield/client';

import { api, asError } from '../api';
import type { LabExchange, McpBrowseResult, ToolLoopResult } from '../api';
import { useActiveGateway, useModelHint } from '../labContext';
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
  IconButton,
  Input,
  Json,
  Loading,
  Notice,
  SectionTitle,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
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
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
  VerdictPill,
} from '../components/ui';
import type { ChipTone } from '../components/ui';
import type { ModelCatalogue } from '../hooks/useModelCatalogue';

interface ToolsMcpProps {
  profileId: string;
  keyAlias: string | null;
  scheme: AuthScheme | undefined;
  onRecorded: () => void;
  catalogue: ModelCatalogue;
}

type Section = 'tools' | 'mcp';

/**
 * Two jobs that used to share one scrolling page: the model calling YOUR
 * functions, and the gateway's own MCP servers. They need different
 * credentials, cost different amounts and answer different questions, so each
 * gets its own tab with one sentence on when to use it.
 *
 * Both tabs stay mounted (`forceMount`), so a result survives a look at the
 * other tab.
 */
export function ToolsMcp(props: ToolsMcpProps) {
  const target = { profileId: props.profileId, keyAlias: props.keyAlias, scheme: props.scheme };
  const [section, setSection] = useState<Section>('tools');
  const gateway = useActiveGateway();

  const models = props.catalogue.models;
  const [model, setModel] = useState('');

  // Keep the choice legal as the shared catalogue arrives or the key changes.
  if (models.length > 0 && !models.some((m) => m.id === model)) {
    setModel(models[0]?.id ?? '');
  }

  return (
    <div className="space-y-5">
      <PageGuide
        purpose="Check the two ways a model can use tools through the gateway: calling functions your own code defines, and using the MCP servers the gateway connects to."
        steps={[
          'Tool calling: leave get_weather ticked and press Run tool loop. The model asks for the weather, the lab answers with a made-up result, and the model writes its reply using it.',
          'Tick both tools and ask for the weather and the time. You should see two calls in one step, each with its own id.',
          'Change the API to Responses and run it again. The same conversation, in that API’s format.',
          'MCP servers: press List servers and tools to see what this key may reach and whether each tool is allowed or blocked.',
          'Use the plug button on a server to check it is actually up, and Call a tool to run one tool through the gateway with no model involved.',
        ]}
        goodLooksLike="The tool call comes back to the lab and the final answer uses the result. Blocked MCP tools are exactly the ones you blocked."
      />

      <Tabs value={section} onValueChange={(v) => setSection(v as Section)}>
        <TabsList variant="underline" aria-label="What to check">
          <TabsTrigger value="tools">
            <Wrench aria-hidden />
            Tool calling
          </TabsTrigger>
          <TabsTrigger value="mcp">
            <Server aria-hidden />
            MCP servers
          </TabsTrigger>
        </TabsList>

        <TabsContent value="tools" forceMount className="mt-3 data-[state=inactive]:hidden">
          <p className="mb-4 max-w-3xl text-sm leading-relaxed text-muted-foreground">
            Use this when your app gives the model its own functions to call: it checks the
            model&rsquo;s request for a function reaches your code, and your answer gets back to the
            model.
          </p>
          <ToolLoopCard
            target={target}
            models={models}
            model={model}
            onModel={setModel}
            onRecorded={props.onRecorded}
          />
        </TabsContent>

        <TabsContent value="mcp" forceMount className="mt-3 data-[state=inactive]:hidden">
          <p className="mb-4 max-w-3xl text-sm leading-relaxed text-muted-foreground">
            Use this to see which MCP servers and tools this key may reach, and to run one of those
            tools through the gateway. No model is involved, so nothing here costs tokens.
          </p>
          {canUse(gateway, 'mcp') ? (
            <McpCard target={target} onRecorded={props.onRecorded} />
          ) : (
            <Notice tone="info" title={notAvailableFor(gateway)}>
              The lab tests MCP servers through TokenShield only. Tool calling, on the other tab,
              works on {gateway.label}.
            </Notice>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ── Tool calling ─────────────────────────────────────────────────────────────

/**
 * The tool loop runs on the two OpenAI-shaped APIs only: the engine's
 * `/api/tools/loop` builds chat and Responses tool shapes, and nothing else.
 */
const LOOP_SURFACES = [
  { id: 'chat.completions', label: 'Chat Completions' },
  { id: 'responses', label: 'Responses' },
] as const;

function ToolLoopCard({
  target,
  models,
  model,
  onModel,
  onRecorded,
}: {
  target: { profileId: string; keyAlias: string | null; scheme: AuthScheme | undefined };
  models: ModelInfo[];
  model: string;
  onModel: (m: string) => void;
  onRecorded: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(['get_weather']);
  const [prompt, setPrompt] = useState('What is the weather in Paris?');
  const [toolChoice, setToolChoice] = useState('auto');
  const [surfaceId, setSurfaceId] = useState('chat.completions');
  const [wrongShape, setWrongShape] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ToolLoopResult | null>(null);
  const [error, setError] = useState<Error | null>(null);

  function run(): void {
    setBusy(true);
    setError(null);
    setResult(null);
    api
      .toolLoop({
        ...target,
        model,
        prompt,
        tools: selected,
        toolChoice,
        surfaceId,
        wrongToolShape: wrongShape,
      })
      .then(setResult)
      .catch((err: unknown) => setError(asError(err)))
      .finally(() => {
        setBusy(false);
        onRecorded();
      });
  }

  const modelHint = useModelHint();

  return (
    <Card
      title="Tool calling"
      subtitle="The model is offered your functions, asks to call one, the lab answers it, and the model finishes its reply. One answer takes two or three requests."
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Model" hint={modelHint}>
          <Select
            value={model === '' ? undefined : model}
            onValueChange={onModel}
            disabled={models.length === 0}
          >
            <SelectTrigger aria-label="Model">
              <SelectValue placeholder="No models loaded" />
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

        <Field label="Prompt" htmlFor="tool-prompt" className="lg:col-span-2">
          <Input id="tool-prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </Field>

        <Field label="Tool choice" hint="Sent as tool_choice">
          <Select value={toolChoice} onValueChange={setToolChoice}>
            <SelectTrigger aria-label="Tool choice">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">auto — the model decides</SelectItem>
              <SelectItem value="none">none — never call a tool</SelectItem>
              <SelectItem value="required">required — must call a tool</SelectItem>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>Force one tool</SelectLabel>
                {TOOL_PRESETS.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.id}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Field label="API">
          <div className="flex flex-wrap items-center gap-3">
            <Tabs value={surfaceId} onValueChange={setSurfaceId}>
              <TabsList aria-label="API">
                {LOOP_SURFACES.map((s) => (
                  <TabsTrigger key={s.id} value={s.id} className="text-xs">
                    {s.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <label
              htmlFor="wrong-shape"
              className="flex items-center gap-2 text-xs text-muted-foreground"
            >
              <Checkbox
                id="wrong-shape"
                checked={wrongShape}
                onCheckedChange={(v) => setWrongShape(v === true)}
                className="data-[state=checked]:border-warn-foreground data-[state=checked]:bg-warn-foreground/80"
              />
              Use the other API&rsquo;s tool format by mistake
            </label>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            The two APIs describe a tool differently, and reusing a Chat Completions tool on
            Responses is a common client mistake. Tick the box to send it that way on purpose and
            see how the gateway answers.
          </p>
        </Field>

        <Field label="Tools offered to the model">
          {/* A ToggleGroup rather than Tabs: several tools can be offered in one
              request, which is the whole point of the mixed-turn case. Tabs would
              silently reduce that to the last one clicked. `onValueChange` hands
              back the FULL next selection, so it replaces rather than toggles. */}
          <ToggleGroup
            type="multiple"
            value={selected}
            onValueChange={setSelected}
            aria-label="Tools offered to the model"
          >
            {TOOL_PRESETS.map((t) => (
              <ToggleGroupItem key={t.id} value={t.id} title={t.why}>
                {t.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <Button
          type="button"
          onClick={run}
          disabled={busy || model.length === 0 || selected.length === 0}
        >
          {busy ? <Spinner /> : <Play />}
          {busy ? 'Running…' : 'Run tool loop'}
        </Button>
        <SpendNote />
        <span className="text-xs text-muted-foreground">
          Up to two model calls: the offer, then the answer.
        </span>
      </div>

      <ErrorNotice error={error} title="The tool loop failed" compact className="mt-3" />

      {result !== null && <ToolLoopReport result={result} />}
    </Card>
  );
}

function ToolLoopReport({ result }: { result: ToolLoopResult }) {
  const allIssues = result.turns.flatMap((t) => t.issues);
  const apiLabel = LOOP_SURFACES.find((s) => s.id === result.surfaceId)?.label ?? result.surfaceId;
  return (
    <div className="mt-4 space-y-4 border-t border-border pt-4 animate-in fade-in-0">
      <div className="flex flex-wrap items-center gap-2">
        {result.swallowed ? (
          <StatusPill status="fail" label="Tool call never reached the lab" />
        ) : result.calledNothing ? (
          <StatusPill status="warn" label="The model called no tool" />
        ) : (
          <StatusPill status="pass" label="Tool call came back and was answered" />
        )}
        <span className="text-xs text-muted-foreground">
          {apiLabel} · {result.turns.length} step{result.turns.length === 1 ? '' : 's'} · offered{' '}
          {result.offered.join(', ')}
        </span>
        {result.wrongToolShape && <Chip tone="warn">other API&rsquo;s tool format</Chip>}
      </div>

      {result.swallowed && (
        <Notice tone="fail" compact title="The gateway answered the tool call itself">
          The model was offered your tools, but no call came back to the lab, and the reply reads
          like the gateway&rsquo;s own &ldquo;unknown tool&rdquo; answer. The gateway handled your
          function as if it were one of its MCP tools instead of handing it back, so your own tools
          cannot work for this organization — and nothing reports an error.
        </Notice>
      )}

      {allIssues.length > 0 && (
        <ul className="space-y-1.5 text-xs">
          {allIssues.map((i, n) => (
            <li
              key={`${i.call}-${n}`}
              className="flex items-start gap-2 rounded-md border border-border bg-background/40 px-3 py-1.5"
            >
              <Chip tone="warn">{i.call}</Chip>
              <span className="text-foreground">{i.issue}</span>
            </li>
          ))}
        </ul>
      )}

      <div>
        <SectionTitle>Steps</SectionTitle>
        <div className="space-y-2">
          {result.turns.map((turn) => (
            <TurnRow key={turn.exchangeId} turn={turn} />
          ))}
        </div>
      </div>

      {result.executed.length > 0 && (
        <div>
          <SectionTitle>What the lab answered</SectionTitle>
          <Json value={result.executed} maxHeight={140} />
        </div>
      )}

      {result.finalText !== null && (
        <div className="rounded-md border border-border bg-background/40 p-3">
          <div className="text-xs text-muted-foreground">Final answer</div>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
            {result.finalText}
          </p>
        </div>
      )}
    </div>
  );
}

function TurnRow({ turn }: { turn: ToolTurn }) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<LabExchange | null>(null);
  const [error, setError] = useState<Error | null>(null);

  function toggle(): void {
    const next = !open;
    setOpen(next);
    if (next && detail === null) {
      setError(null);
      api
        .exchange(turn.exchangeId)
        .then(setDetail)
        .catch((err: unknown) => setError(asError(err)));
    }
  }

  return (
    <div className="overflow-hidden rounded-md border border-border">
      <Button
        type="button"
        variant="ghost"
        onClick={toggle}
        aria-expanded={open}
        className="h-auto w-full flex-wrap justify-start gap-3 rounded-none px-3 py-2 text-left text-xs font-normal"
      >
        <ChevronRight
          aria-hidden
          className={cn('size-3.5 text-muted-foreground transition-transform', open && 'rotate-90')}
        />
        <span className="text-muted-foreground">Step {turn.index}</span>
        <span className="text-foreground">
          {turn.kind === 'request' ? 'Offer the tools' : 'Send the answers back'}
        </span>
        <span className="mono text-foreground">{turn.status ?? '—'}</span>
        <VerdictPill kind={turn.verdictKind} />
        {turn.finishReason !== undefined && (
          <span className="mono text-muted-foreground">finish: {turn.finishReason}</span>
        )}
        <span className="text-muted-foreground">
          {turn.toolCalls.length} call{turn.toolCalls.length === 1 ? '' : 's'}
        </span>
        <span className="mono ml-auto text-muted-foreground">{turn.totalMs} ms</span>
      </Button>

      {turn.toolCalls.length > 0 && (
        <div className="space-y-0.5 border-t border-border px-3 py-2">
          {turn.toolCalls.map((c, i) => (
            <div key={`${c.id}-${i}`} className="mono text-xs text-muted-foreground">
              <span className="text-info-foreground">{c.name}</span>
              <span> id={c.id || '(none)'} </span>
              <span>{c.argumentsText}</span>
            </div>
          ))}
        </div>
      )}

      {open &&
        (error !== null ? (
          <div className="border-t border-border p-3">
            <ErrorNotice error={error} title="Could not load this step" compact />
          </div>
        ) : detail === null ? (
          <div className="border-t border-border">
            <Loading>Loading the request…</Loading>
          </div>
        ) : (
          <ExchangeDetail exchange={detail} />
        ))}
    </div>
  );
}

// ── MCP servers ──────────────────────────────────────────────────────────────

function McpCard({
  target,
  onRecorded,
}: {
  target: { profileId: string; keyAlias: string | null; scheme: AuthScheme | undefined };
  onRecorded: () => void;
}) {
  const [busy, setBusy] = useState<'browse' | 'aggregate' | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [result, setResult] = useState<McpBrowseResult | null>(null);
  const [aggregate, setAggregate] = useState<LabExchange | null>(null);
  const [testResult, setTestResult] = useState<LabExchange | null>(null);
  const [error, setError] = useState<Error | null>(null);

  function onTest(server: string): void {
    setError(null);
    setTestResult(null);
    setTesting(server);
    api
      .mcpTest({ ...target, server })
      .then(setTestResult)
      .catch((err: unknown) => setError(asError(err)))
      .finally(() => {
        setTesting(null);
        onRecorded();
      });
  }

  function browse(): void {
    setBusy('browse');
    setError(null);
    api
      .mcpBrowse(target)
      .then(setResult)
      .catch((err: unknown) => setError(asError(err)))
      .finally(() => {
        setBusy(null);
        onRecorded();
      });
  }

  function callAggregate(): void {
    setBusy('aggregate');
    setError(null);
    api
      .mcpAggregate(target)
      .then(setAggregate)
      .catch((err: unknown) => setError(asError(err)))
      .finally(() => {
        setBusy(null);
        onRecorded();
      });
  }

  return (
    <div className="space-y-5">
      <Card
        title="What this key may reach"
        subtitle="The MCP servers and tools this key is allowed to see, with each tool's policy."
      >
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            onClick={browse}
            disabled={busy !== null}
            variant="outline"
            size="sm"
          >
            {busy === 'browse' ? <Spinner /> : <ListTree />}
            List servers and tools
          </Button>
          <Button
            type="button"
            onClick={callAggregate}
            disabled={busy !== null}
            variant="outline"
            size="sm"
            title="POST /v1/mcp, method tools/list"
          >
            {busy === 'aggregate' ? <Spinner /> : <Network />}
            Ask as an MCP client would
          </Button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          &ldquo;Ask as an MCP client would&rdquo; uses the single endpoint that Cursor, Claude
          Desktop and the MCP SDKs connect to (<span className="mono">POST /v1/mcp</span>). On a
          local gateway it only works when <span className="mono">MCP_TEST_ALLOW_HOSTS</span> is
          set; when it is empty every host is refused, which looks like MCP is broken.
        </p>

        <ErrorNotice error={error} compact className="mt-3" />

        {result !== null && (
          <div className="mt-4 space-y-4 border-t border-border pt-4 animate-in fade-in-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Chip>GET /v1/mcp/servers</Chip>
              <span className="mono text-foreground">{result.servers.status ?? '—'}</span>
              <VerdictPill kind={result.servers.verdict.kind} />
              <span aria-hidden className="mx-1">
                ·
              </span>
              <Chip>GET /v1/mcp/tools</Chip>
              <span className="mono text-foreground">{result.tools.status ?? '—'}</span>
              <VerdictPill kind={result.tools.verdict.kind} />
            </div>

            {result.servers.parsed.length === 0 && result.tools.parsed.length === 0 ? (
              <Notice tone="warn" compact title="This key sees no MCP servers">
                That means one of two things, and the gateway answers both the same way (an empty
                list with a 200): no servers are set up for this key, or they are set up and the
                gateway could not reach them.
              </Notice>
            ) : (
              <>
                <PolicySummary tools={result.tools.parsed} />
                {result.servers.parsed.map((server) => (
                  <div key={server.id} className="overflow-hidden rounded-md border border-border">
                    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/30 px-3 py-2 text-xs">
                      <Server aria-hidden className="size-3.5 text-muted-foreground" />
                      <span className="text-sm text-foreground">{server.name}</span>
                      <span className="mono text-xs text-muted-foreground">{server.id}</span>
                      <Chip>{server.transport}</Chip>
                      <span className="text-xs text-muted-foreground">
                        {server.tools.length} tool{server.tools.length === 1 ? '' : 's'}
                      </span>
                      <IconButton
                        label={`Check whether ${server.name} is up`}
                        side="left"
                        onClick={() => onTest(server.id)}
                        disabled={testing !== null}
                        className="ml-auto"
                      >
                        {testing === server.id ? <Spinner /> : <PlugZap />}
                      </IconButton>
                    </div>
                    {server.tools.length > 0 && (
                      <Table className="table-fixed text-xs">
                        <TableHeader className="bg-muted/20">
                          <TableRow>
                            <TableHead className="w-[32%]">Tool</TableHead>
                            <TableHead className="w-[14%]">Policy</TableHead>
                            <TableHead>Description</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {server.tools.map((t) => (
                            <TableRow key={t.name}>
                              <TableCell className="mono truncate text-foreground" title={t.name}>
                                {t.name}
                              </TableCell>
                              <TableCell>
                                <PolicyPill policy={t.policy} />
                              </TableCell>
                              <TableCell
                                className="truncate text-muted-foreground"
                                title={t.description ?? ''}
                              >
                                {t.description ?? '—'}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </div>
                ))}
              </>
            )}

            <details className="rounded-md border border-border bg-background/40 px-3 py-2">
              <summary className="cursor-pointer select-none text-xs text-muted-foreground hover:text-foreground">
                Raw responses
              </summary>
              <div className="mt-2 grid gap-3 lg:grid-cols-2">
                <Json value={result.servers.body} maxHeight={220} collapsedByDefault />
                <Json value={result.tools.body} maxHeight={220} collapsedByDefault />
              </div>
            </details>
          </div>
        )}

        {testResult !== null && (
          <div className="mt-4 border-t border-border pt-4 animate-in fade-in-0">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-foreground">Is the server up?</span>
              <Chip>POST /v1/mcp/servers/test</Chip>
              <span className="mono text-foreground">{testResult.response?.status ?? '—'}</span>
              <VerdictPill kind={testResult.verdict.kind} />
            </div>
            <Json
              value={testResult.response?.body ?? testResult.response?.bodyText}
              maxHeight={200}
            />
          </div>
        )}

        {aggregate !== null && (
          <div className="mt-4 border-t border-border pt-4 animate-in fade-in-0">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-foreground">As an MCP client sees it</span>
              <Chip>POST /v1/mcp · tools/list</Chip>
              <span className="mono text-foreground">{aggregate.response?.status ?? '—'}</span>
              <VerdictPill kind={aggregate.verdict.kind} />
              {aggregate.gateway.mcpSessionId !== undefined && (
                <span className="mono text-info-foreground">
                  Mcp-Session-Id: {aggregate.gateway.mcpSessionId}
                </span>
              )}
            </div>
            <Json
              value={aggregate.response?.body ?? aggregate.response?.bodyText}
              maxHeight={240}
            />
          </div>
        )}

        {result === null && aggregate === null && busy === null && (
          <Empty icon={Server} className="mt-4">
            Nothing loaded yet. Press List servers and tools.
          </Empty>
        )}
      </Card>

      <CallToolCard target={target} servers={result} onRecorded={onRecorded} />
    </div>
  );
}

/**
 * One MCP tool, run through the gateway with no model in the loop
 * (`POST /v1/mcp/tools/call`). The server and tool come from the listing when
 * there is one, so the names are the ones the gateway itself reported.
 */
function CallToolCard({
  target,
  servers,
  onRecorded,
}: {
  target: { profileId: string; keyAlias: string | null; scheme: AuthScheme | undefined };
  servers: McpBrowseResult | null;
  onRecorded: () => void;
}) {
  const listed = servers?.servers.parsed ?? [];
  const [serverId, setServerId] = useState('');
  const [toolName, setToolName] = useState('');
  const [args, setArgs] = useState('{}');
  const [busy, setBusy] = useState(false);
  const [called, setCalled] = useState<LabExchange | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const server = listed.find((s) => s.id === serverId);
  const tools = server?.tools ?? [];

  let parsedArgs: unknown = null;
  let argsError: string | null = null;
  try {
    parsedArgs = JSON.parse(args);
  } catch (e) {
    argsError = e instanceof Error ? e.message : String(e);
  }

  function call(): void {
    if (argsError !== null || serverId === '' || toolName === '') return;
    setBusy(true);
    setError(null);
    setCalled(null);
    api
      .mcpCall({ ...target, server: serverId, name: toolName, arguments: parsedArgs })
      .then(setCalled)
      .catch((err: unknown) => setError(asError(err)))
      .finally(() => {
        setBusy(false);
        onRecorded();
      });
  }

  return (
    <Card
      title="Call a tool"
      subtitle="Run one MCP tool through the gateway, the way an agent would, with no model in between."
    >
      {listed.length === 0 ? (
        <Empty icon={Wrench}>List the servers and tools above first, then pick one here.</Empty>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Server">
              <Select
                value={serverId === '' ? undefined : serverId}
                onValueChange={(v) => {
                  setServerId(v);
                  setToolName('');
                }}
              >
                <SelectTrigger aria-label="Server">
                  <SelectValue placeholder="Pick a server" />
                </SelectTrigger>
                <SelectContent>
                  {listed.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Tool">
              <Select
                value={toolName === '' ? undefined : toolName}
                onValueChange={setToolName}
                disabled={tools.length === 0}
              >
                <SelectTrigger aria-label="Tool">
                  <SelectValue
                    placeholder={
                      serverId === '' ? 'Pick a server first' : 'No tools on this server'
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {tools.map((t) => (
                    <SelectItem key={t.name} value={t.name}>
                      {t.name} ({t.policy})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          <Field
            label="Arguments (JSON)"
            htmlFor="mcp-call-args"
            className="mt-4"
            hint={argsError === null ? undefined : `Not valid JSON: ${argsError}`}
          >
            <Textarea
              id="mcp-call-args"
              value={args}
              onChange={(e) => setArgs(e.target.value)}
              rows={4}
              className={cn('mono text-xs', argsError !== null && 'border-fail-foreground/60')}
            />
          </Field>

          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4">
            <Button
              type="button"
              onClick={call}
              disabled={busy || serverId === '' || toolName === '' || argsError !== null}
            >
              {busy ? <Spinner /> : <Play />}
              {busy ? 'Calling…' : 'Call the tool'}
            </Button>
            <span className="text-xs text-muted-foreground">
              The tool really runs on its server. A blocked tool should be refused by the gateway.
            </span>
          </div>
        </>
      )}

      <ErrorNotice error={error} title="The call failed" compact className="mt-3" />

      {called !== null && (
        <div className="mt-4 border-t border-border pt-4 animate-in fade-in-0">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <Chip>POST /v1/mcp/tools/call</Chip>
            <span className="mono text-foreground">{called.response?.status ?? '—'}</span>
            <VerdictPill kind={called.verdict.kind} />
          </div>
          <Json value={called.response?.body ?? called.response?.bodyText} maxHeight={260} />
        </div>
      )}
    </Card>
  );
}

// ── MCP policy ───────────────────────────────────────────────────────────────

const POLICY_TONE: Record<McpPolicy, ChipTone> = {
  allow: 'ok',
  ask: 'warn',
  block: 'fail',
  unknown: 'neutral',
};

function PolicyPill({ policy }: { policy: McpPolicy }) {
  return <Chip tone={POLICY_TONE[policy]}>{policy}</Chip>;
}

/**
 * The counts, and the thing worth knowing about them.
 *
 * A tool being listed is not the same as a tool being usable — the list
 * endpoint returns blocked tools too, with their policy attached. And `ask` is
 * a value the API still advertises although the gateway's enforcement model no
 * longer has an ask state, so a client branching on it is coding against
 * something nothing should produce.
 */
function PolicySummary({ tools }: { tools: McpTool[] }) {
  const t = tallyPolicies(tools);
  return (
    <div className="rounded-md border border-border bg-background/40 p-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">
          {t.total} tool{t.total === 1 ? '' : 's'} this key can see:
        </span>
        <PolicyPill policy="allow" />
        <span className="mono text-foreground">{t.allow}</span>
        <PolicyPill policy="block" />
        <span className="mono text-foreground">{t.block}</span>
        {t.ask > 0 && (
          <>
            <PolicyPill policy="ask" />
            <span className="mono text-foreground">{t.ask}</span>
          </>
        )}
        {t.unknown > 0 && (
          <>
            <PolicyPill policy="unknown" />
            <span className="mono text-foreground">{t.unknown}</span>
          </>
        )}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        Listed is not the same as usable: a <span className="mono">block</span> tool still shows up
        here, with its policy next to it.
        {t.ask > 0 && (
          <>
            {' '}
            <span className="text-warn-foreground">
              Look twice at an <span className="mono">ask</span> tool: the gateway still lists that
              policy, but no longer has an ask step, so it is unclear what happens when it is
              called.
            </span>
          </>
        )}
      </p>
    </div>
  );
}
