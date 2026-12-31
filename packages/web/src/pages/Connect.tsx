import { Search, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';

import type { AuthScheme, McpEntitlement, McpPolicy } from '@tokenshield/client';

import type { LabConfigResponse, PreflightResponse } from '../api';
import { PageGuide } from '../components/PageGuide';
import { TargetPicker } from '../components/TargetPicker';
import { Card, Chip, Empty, Input, Json, Notice, StatusPill } from '../components/ui';
import type { ChipTone } from '../components/ui';

interface ConnectProps {
  config: LabConfigResponse;
  profileId: string;
  keyAlias: string | null;
  scheme: AuthScheme;
  onProfile: (id: string) => void;
  onKey: (alias: string | null) => void;
  onScheme: (scheme: AuthScheme) => void;
  onTargetsChanged: () => void;
  onRun: () => void;
  running: boolean;
  result: PreflightResponse | null;
  error: Error | null;
}

const POLICY_TONE: Record<McpPolicy, ChipTone> = {
  allow: 'ok',
  ask: 'warn',
  block: 'fail',
  unknown: 'neutral',
};

export function Connect(props: ConnectProps) {
  const { config, result } = props;
  const [modelFilter, setModelFilter] = useState('');

  // `mcp` is `unknown` on PreflightResult to keep types.ts free of an import
  // cycle (mcp.ts already imports from types.ts), so it is narrowed here — the
  // same treatment `metrics` gets.
  const mcp = result?.mcp as McpEntitlement | undefined;

  const models = useMemo(() => {
    const all = result?.models ?? [];
    const needle = modelFilter.trim().toLowerCase();
    if (needle.length === 0) return all;
    return all.filter(
      (m) =>
        m.id.toLowerCase().includes(needle) ||
        (m.display_name ?? '').toLowerCase().includes(needle),
    );
  }, [result, modelFilter]);

  const passed = result?.checks.filter((c) => c.status === 'pass').length ?? 0;

  return (
    <div className="space-y-5">
      <PageGuide
        purpose="Check that your gateway and credential work before you test anything else. Everything on this page is free."
        steps={[
          'Pick a gateway and a credential. Use Add gateway to enter a new address, and pick its type if it is not TokenShield (LiteLLM, OpenRouter, Portkey and others).',
          'Press Run preflight.',
          'Read the checks from top to bottom. If one fails, fix that first, because later checks can fail or be skipped because of it.',
          'Look through the models and MCP tools listed for this credential, and check they are the ones you expect.',
        ]}
        goodLooksLike="The result says ready, and the model and MCP lists match how the credential was set up."
      />

      {config.warnings.length > 0 && (
        <Notice tone="warn" title="Configuration">
          <ul className="list-disc space-y-1 pl-4">
            {config.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <p className="mono pt-1 text-xs text-muted-foreground">{config.envFile}</p>
        </Notice>
      )}

      <TargetPicker
        profiles={config.profiles}
        keys={config.keys}
        activeProfileId={props.profileId}
        activeKeyAlias={props.keyAlias}
        onProfile={props.onProfile}
        onKey={props.onKey}
        onTargetsChanged={props.onTargetsChanged}
        onRun={props.onRun}
        running={props.running}
        runError={props.error}
      />

      <Card
        title="Preflight"
        subtitle={
          result !== null
            ? `${result.profile.label} · ${result.profile.baseUrl} · ${result.keyAlias ?? 'no credential'} · ${result.durationMs} ms`
            : 'Not run yet'
        }
        right={
          result !== null ? (
            <>
              <span className="text-xs text-muted-foreground">
                {passed} of {result.checks.length} passed
              </span>
              <StatusPill
                status={result.ok ? 'pass' : 'fail'}
                label={result.ok ? 'ready' : 'blocked'}
              />
            </>
          ) : undefined
        }
      >
        {result === null ? (
          <Empty icon={ShieldCheck}>
            Press Run preflight to check that the gateway answers, accepts this credential and lists
            its models.
          </Empty>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-md border border-border animate-in fade-in-0">
            {result.checks.map((check) => (
              <li key={check.id} className="flex items-start gap-3 px-3 py-2.5">
                <div className="w-20 shrink-0 pt-0.5">
                  <StatusPill status={check.status} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-foreground">{check.label}</div>
                  <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                    {check.detail}
                  </div>
                </div>
                {check.latencyMs !== undefined && (
                  <div className="mono shrink-0 pt-0.5 text-xs text-muted-foreground">
                    {check.latencyMs} ms
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {result !== null && result.models.length > 0 && (
        <Card
          title="Models available to this credential"
          subtitle="What the gateway lists for this credential. A model can be listed here and still be refused, so test it in the Playground."
          right={
            <div className="relative">
              <Search
                aria-hidden
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
                placeholder="Filter models"
                aria-label="Filter models"
                className="mono h-8 w-48 pl-8 text-xs"
              />
            </div>
          }
        >
          {models.length === 0 ? (
            <Empty>No model matches &ldquo;{modelFilter}&rdquo;.</Empty>
          ) : (
            <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {models.map((m) => (
                <div
                  key={m.id}
                  className="min-w-0 rounded-md border border-border bg-background/40 px-3 py-2"
                >
                  <div className="mono truncate text-xs text-foreground" title={m.id}>
                    {m.id}
                  </div>
                  {(m.display_name !== undefined || m.anthropic_family_tier !== undefined) && (
                    <div className="mt-1 flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
                      {m.display_name !== undefined && (
                        <span className="truncate">{m.display_name}</span>
                      )}
                      {m.anthropic_family_tier !== undefined && (
                        <Chip tone="alt">{m.anthropic_family_tier}</Chip>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          <p className="mt-3 text-xs text-muted-foreground">
            {models.length} of {result.models.length} shown
          </p>
        </Card>
      )}

      {mcp !== undefined && (
        <Card
          title="MCP servers and tools for this credential"
          subtitle="Read live from the gateway on every run"
        >
          <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
            <span className="text-foreground">{mcp.usable} usable</span>
            {mcp.totals.block > 0 && <> · {mcp.totals.block} blocked</>}
            {mcp.totals.ask > 0 && (
              <>
                {' '}
                · {mcp.totals.ask} marked <code className="mono">ask</code>
              </>
            )}{' '}
            across {mcp.servers.length} server{mcp.servers.length === 1 ? '' : 's'}. A blocked tool
            is hidden from the model, not refused, so this list is where you confirm that a block
            works.
          </p>

          {mcp.servers.length > 0 && mcp.usable === 0 && (
            <Notice tone="warn" compact title="Servers, but no usable tools" className="mb-3">
              <p>
                This credential can see MCP servers but cannot use any of their tools. Check the
                tool policy for these servers.
              </p>
            </Notice>
          )}

          <div className="space-y-3">
            {mcp.servers.map((server) => (
              <div
                key={server.id ?? server.name}
                className="overflow-hidden rounded-md border border-border"
              >
                <div className="flex flex-wrap items-baseline gap-2 border-b border-border bg-muted/30 px-3 py-2">
                  <span className="text-sm text-foreground">{server.name}</span>
                  {server.id !== undefined && (
                    <code className="mono text-2xs text-muted-foreground">{server.id}</code>
                  )}
                  <span className="ml-auto text-2xs text-muted-foreground">
                    {server.tools.length} tool{server.tools.length === 1 ? '' : 's'}
                  </span>
                </div>

                {server.tools.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    No tools listed for this server.
                  </p>
                ) : (
                  <ul className="divide-y divide-border">
                    {server.tools.map((tool) => (
                      <li
                        key={tool.name}
                        className="grid grid-cols-[4rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 px-3 py-1.5"
                      >
                        <Chip tone={POLICY_TONE[tool.policy]} className="justify-center">
                          {tool.policy}
                        </Chip>
                        <span className="mono truncate text-2xs text-foreground" title={tool.name}>
                          {tool.name}
                        </span>
                        {/*
                          The wire name is DERIVED, not reported — it appears in no
                          API response, yet it is the only name the model sees and
                          the only one a forced-call test can use.
                        */}
                        {tool.wire.name !== undefined ? (
                          <code
                            className="mono truncate text-2xs text-info-foreground"
                            title={`Wire name: ${tool.wire.name}`}
                          >
                            {tool.wire.name}
                          </code>
                        ) : (
                          <span className="text-2xs text-muted-foreground" title={tool.wire.note}>
                            wire name not derivable
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>

          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            The blue name is what the model sees. The gateway does not list it, so the lab works it
            out from the server name. Use it to force a call to a blocked tool and check that the
            refusal says <code className="mono">policy_block</code>.
          </p>
        </Card>
      )}

      {result?.metrics !== undefined && (
        <Card
          title="Gateway metrics"
          subtitle="GET /api/v1/metrics — the gateway's in-process counters"
        >
          <Json value={result.metrics} maxHeight={240} collapsedByDefault />
        </Card>
      )}
    </div>
  );
}
