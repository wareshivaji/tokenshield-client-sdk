import {
  Activity,
  ChevronUp,
  FlaskConical,
  GitCompareArrows,
  Landmark,
  ListChecks,
  PlugZap,
  Send,
  Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

import { canUse, gatewayInfo, notAvailableFor, wireScheme } from '@tokenshield/client';
import type { AuthScheme, GatewayKind } from '@tokenshield/client';

import { api, asError, isCallKey } from './api';
import type { LabConfigResponse, LabExchangeSummary, PreflightResponse } from './api';
import { ExchangeLog } from './components/ExchangeLog';
import { TargetBar } from './components/TargetBar';
import { Button, Notice, Spinner } from './components/ui';
import { GatewayContext, LabConfigContext } from './labContext';
import type { GatewayContextValue } from './labContext';
import { cn } from './lib/utils';
import { useModelCatalogue } from './hooks/useModelCatalogue';
import { Connect } from './pages/Connect';
import { Governance } from './pages/Governance';
import { Playground } from './pages/Playground';
import { PromptLab } from './pages/PromptLab';
import { Scenarios } from './pages/Scenarios';
import { SdkCompare } from './pages/SdkCompare';
import { Streaming } from './pages/Streaming';
import { ToolsMcp } from './pages/ToolsMcp';

interface NavItem {
  id: string;
  label: string;
  /** One line under the name in the sidebar. */
  blurb: string;
  icon: LucideIcon;
}

/**
 * The eight pages, grouped by what you are trying to do rather than listed
 * flat. A first-time reader should be able to tell where to start, and what the
 * tool is for, from the sidebar alone. What a page is for, in full, is its own
 * PageGuide.
 */
const NAV: ReadonlyArray<{ section: string; items: NavItem[] }> = [
  {
    section: 'Set up',
    items: [
      {
        id: 'connect',
        label: 'Connect',
        blurb: 'Is my setup working?',
        icon: PlugZap,
      },
    ],
  },
  {
    section: 'Send',
    items: [
      {
        id: 'playground',
        label: 'Playground',
        blurb: 'Send one request',
        icon: Send,
      },
      {
        id: 'streaming',
        label: 'Streaming',
        blurb: 'Watch a reply arrive',
        icon: Activity,
      },
      {
        id: 'prompts',
        label: 'Prompt lab',
        blurb: 'One prompt, every API',
        icon: FlaskConical,
      },
      {
        id: 'sdk-compare',
        label: 'SDK compare',
        blurb: 'What a real SDK sees',
        icon: GitCompareArrows,
      },
    ],
  },
  {
    section: 'Govern',
    items: [
      {
        id: 'governance',
        label: 'Governance',
        blurb: 'Do my key limits work?',
        icon: Landmark,
      },
      {
        id: 'tools',
        label: 'Tools & MCP',
        blurb: 'Tool calls and MCP servers',
        icon: Wrench,
      },
    ],
  },
  {
    section: 'Verify',
    items: [
      {
        id: 'scenarios',
        label: 'Scenarios',
        blurb: 'Run many checks at once',
        icon: ListChecks,
      },
    ],
  },
];

const PAGES = NAV.flatMap((group) => group.items);

/** The page named in the URL (`#/playground`), so a refresh stays where it was. */
function pageFromHash(): string {
  const id = window.location.hash.replace(/^#\/?/, '');
  return PAGES.some((p) => p.id === id) ? id : 'connect';
}

/** The lab configuration and the gateway kinds, for components deep in the tree. */
function LabProviders({
  config,
  gateway,
  children,
}: {
  config: LabConfigResponse;
  gateway: GatewayContextValue;
  children: ReactNode;
}) {
  return (
    <LabConfigContext.Provider value={config}>
      <GatewayContext.Provider value={gateway}>{children}</GatewayContext.Provider>
    </LabConfigContext.Provider>
  );
}

export function App() {
  const [config, setConfig] = useState<LabConfigResponse | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [page, setPage] = useState(pageFromHash);
  const [logOpen, setLogOpen] = useState(false);

  const [profileId, setProfileId] = useState('');
  const [keyAlias, setKeyAlias] = useState<string | null>(null);
  const [scheme, setScheme] = useState<AuthScheme>('bearer');

  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<PreflightResponse | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const [runs, setRuns] = useState<LabExchangeSummary[]>([]);
  const [runsTotal, setRunsTotal] = useState(0);
  const [runsCapacity, setRunsCapacity] = useState(0);

  // Gateway kinds, read once. An engine without them leaves this empty, and
  // every profile then behaves as TokenShield, exactly as before.
  const [kinds, setKinds] = useState<GatewayKind[]>([]);
  useEffect(() => {
    let live = true;
    api
      .gatewayKinds()
      .then((k) => {
        if (live) setKinds(k);
      })
      .catch(() => {
        /* an older engine: no kinds, everything is TokenShield */
      });
    return () => {
      live = false;
    };
  }, []);

  const gateway = useMemo(
    () =>
      gatewayInfo(
        config?.profiles.find((p) => p.id === profileId),
        kinds,
      ),
    [config, profileId, kinds],
  );
  // TokenShield sends the Bearer / x-api-key switch as today; any other kind
  // sends no scheme, so the engine uses that gateway's own key header.
  const sendScheme = wireScheme(gateway, scheme);
  const gatewayValue = useMemo(() => ({ kinds, activeProfileId: profileId }), [kinds, profileId]);

  // The sidebar links only change the hash; this is what changes the page, so
  // the browser's back button works the same way.
  useEffect(() => {
    const onHashChange = (): void => setPage(pageFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const target = useMemo(
    () => ({ profileId, keyAlias, scheme: sendScheme }),
    [profileId, keyAlias, sendScheme],
  );
  const catalogue = useModelCatalogue(target);

  useEffect(() => {
    api
      .config()
      .then((cfg) => {
        setConfig(cfg);
        setProfileId(cfg.defaults.profileId);
        setKeyAlias(cfg.defaults.keyAlias);
        setRunsCapacity(cfg.historyLimit);
      })
      .catch((err: unknown) => {
        setBootError(asError(err).message);
      });
  }, []);

  /**
   * Refetch after a session target was added or removed. Selection is
   * re-validated here rather than in the picker: removing the selected key
   * would otherwise leave the target bar naming something that no longer
   * exists, and the next call would 400 on an alias the UI still shows.
   */
  const refreshConfig = useCallback(() => {
    api
      .config()
      .then((cfg) => {
        setConfig(cfg);
        setRunsCapacity(cfg.historyLimit);
        setProfileId((current) =>
          cfg.profiles.some((p) => p.id === current) ? current : cfg.defaults.profileId,
        );
        setKeyAlias((current) =>
          current === null || cfg.keys.some((k) => k.alias === current)
            ? current
            : cfg.defaults.keyAlias,
        );
      })
      .catch(() => {
        /* transient — the page keeps working with the config it already has */
      });
  }, []);

  const refreshRuns = useCallback(() => {
    api
      .runs()
      .then((r) => {
        setRuns(r.exchanges);
        setRunsTotal(r.total);
        setRunsCapacity(r.capacity);
      })
      .catch(() => {
        /* the log is a convenience; a failed refresh must not break the page */
      });
  }, []);

  useEffect(() => refreshRuns(), [refreshRuns]);

  const runPreflight = useCallback(() => {
    setRunning(true);
    setError(null);
    api
      .preflight({ profileId, keyAlias, scheme: sendScheme })
      .then((res) => setResult(res))
      .catch((err: unknown) => setError(asError(err)))
      .finally(() => {
        setRunning(false);
        refreshRuns();
      });
  }, [profileId, keyAlias, sendScheme, refreshRuns]);

  if (bootError !== null) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="w-full max-w-lg space-y-4">
          <Notice tone="fail" title="The lab engine is not answering">
            <p>{bootError}</p>
            <p className="text-muted-foreground">
              Start it in the tokenshield-lab-engine repo, then reload this page:
            </p>
          </Notice>
          <pre className="mono overflow-x-auto rounded-md border border-border bg-card px-3 py-2 text-xs text-foreground">
            python -m uvicorn engine.app:app --host 127.0.0.1 --port 8801
          </pre>
          <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      </div>
    );
  }

  if (config === null) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
        <Spinner />
        Loading lab configuration…
      </div>
    );
  }

  const hasCallKey = config.keys.some(isCallKey);
  const pageProps = { profileId, keyAlias, scheme: sendScheme, onRecorded: refreshRuns };
  // A workload identity still selected after switching to another kind of gateway.
  const wifOnOtherGateway =
    !canUse(gateway, 'wif') && config.keys.some((k) => k.alias === keyAlias && k.kind === 'wif');
  const current = PAGES.find((p) => p.id === page) ?? PAGES[0]!;

  return (
    <LabProviders config={config} gateway={gatewayValue}>
      <div className="flex h-full">
        <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-sidebar">
          <div className="flex items-center gap-3 border-b border-border px-4 py-5">
            {/* Also the favicon, so the mark is drawn in one place. */}
            <img src="/logo.svg" alt="" className="size-12 shrink-0" />
            <div className="min-w-0">
              <div className="text-xl leading-tight font-medium text-foreground">TokenShield</div>
              <div className="text-sm text-muted-foreground">Lab</div>
            </div>
          </div>

          <nav aria-label="Pages" className="flex-1 overflow-auto px-2 py-3">
            {NAV.map((group) => (
              <div key={group.section} className="mb-4">
                <div className="px-3 pb-1.5 text-2xs font-medium uppercase tracking-wider text-muted-foreground">
                  {group.section}
                </div>
                <ul className="space-y-0.5">
                  {group.items.map((item) => {
                    const active = item.id === page;
                    const Icon = item.icon;
                    return (
                      <li key={item.id}>
                        <Button
                          asChild
                          variant="ghost"
                          className={cn(
                            'relative h-auto w-full items-start justify-start gap-2.5 px-3 py-2 text-left font-normal',
                            // `hover:bg-secondary` repeated so hovering the CURRENT page
                            // does not dim it - ghost's hover is secondary/60, which is
                            // lighter than the active fill and read as losing selection.
                            active && 'bg-secondary hover:bg-secondary',
                          )}
                        >
                          <a href={`#/${item.id}`} aria-current={active ? 'page' : undefined}>
                            {active && (
                              <span
                                aria-hidden
                                className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-primary"
                              />
                            )}
                            <Icon
                              aria-hidden
                              className={cn(
                                'mt-0.5 size-4',
                                active ? 'text-info-foreground' : 'text-muted-foreground',
                              )}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm text-foreground">{item.label}</span>
                              <span className="block text-xs leading-tight text-muted-foreground">
                                {item.blurb}
                              </span>
                            </span>
                          </a>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>

          <p className="border-t border-border px-4 py-3 text-xs leading-relaxed text-muted-foreground">
            History is kept in memory and clears when the engine restarts.
          </p>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <TargetBar
            profiles={config.profiles}
            keys={config.keys}
            profileId={profileId}
            keyAlias={keyAlias}
            scheme={scheme}
            gateway={gateway}
            onProfile={setProfileId}
            onKey={setKeyAlias}
            onScheme={setScheme}
            logCount={runsTotal}
            logOpen={logOpen}
            onToggleLog={() => setLogOpen((o) => !o)}
          />

          {/* Keyed by page, so each one opens at the top rather than at the
              last page's scroll position. */}
          <main key={page} className="min-h-0 flex-1 overflow-auto">
            <div className="mx-auto w-full max-w-[1680px] space-y-5 px-6 py-6">
              {/* The description under the title is each page's PageGuide. */}
              <h1 className="mb-2 text-2xl font-medium text-foreground">{current.label}</h1>

              {!hasCallKey && (
                <Notice tone="warn" title="No credential configured">
                  <p>
                    Nothing here can talk to a gateway yet. Add a key on <strong>Connect</strong>,
                    or put <span className="mono">TSLAB_KEY_&lt;ALIAS&gt;=cg-ak-…</span> (an API
                    key) or <span className="mono">TSLAB_WIF_&lt;ALIAS&gt;=…</span> (a workload
                    identity) in <span className="mono">.env.local</span> and restart the engine.
                  </p>
                </Notice>
              )}
              {hasCallKey && keyAlias === null && (
                <Notice tone="info" title="No credential selected">
                  <p>
                    Pick one in the bar above — the gateway will refuse everything until you do.
                  </p>
                </Notice>
              )}
              {wifOnOtherGateway && (
                <Notice tone="info" title={`Workload identity: ${notAvailableFor(gateway)}`}>
                  <p>
                    Only TokenShield signs in with a workload identity. Pick an API key in the bar
                    above.
                  </p>
                </Notice>
              )}

              {page === 'playground' ? (
                <Playground {...pageProps} catalogue={catalogue} />
              ) : page === 'streaming' ? (
                <Streaming {...pageProps} catalogue={catalogue} />
              ) : page === 'sdk-compare' ? (
                <SdkCompare {...pageProps} catalogue={catalogue} />
              ) : page === 'prompts' ? (
                <PromptLab {...pageProps} catalogue={catalogue} />
              ) : page === 'scenarios' ? (
                <Scenarios
                  {...pageProps}
                  toggleScheme={scheme}
                  config={config}
                  catalogue={catalogue}
                />
              ) : page === 'tools' ? (
                <ToolsMcp {...pageProps} catalogue={catalogue} />
              ) : page === 'governance' ? (
                <Governance
                  {...pageProps}
                  catalogue={catalogue}
                  keys={config.keys}
                  onTargetsChanged={refreshConfig}
                  onKey={setKeyAlias}
                />
              ) : (
                <Connect
                  config={config}
                  profileId={profileId}
                  keyAlias={keyAlias}
                  scheme={scheme}
                  onProfile={setProfileId}
                  onKey={setKeyAlias}
                  onScheme={setScheme}
                  onTargetsChanged={refreshConfig}
                  onRun={runPreflight}
                  running={running}
                  result={result}
                  error={error}
                />
              )}
            </div>
          </main>

          {/*
            The log is a drawer, not a page section. It used to sit at the bottom
            of every page, always open, pushing the actual work down the screen —
            and it is reference material you consult, not content you read.
          */}
          {logOpen ? (
            <div className="max-h-[45vh] shrink-0 overflow-auto border-t border-border bg-sidebar p-4 animate-in fade-in-0 slide-in-from-bottom-2">
              <ExchangeLog
                runs={runs}
                total={runsTotal}
                capacity={runsCapacity}
                onRefresh={refreshRuns}
                onMinimize={() => setLogOpen(false)}
              />
            </div>
          ) : (
            // Minimized: a thin bar where the drawer was, so it opens from where
            // it closed, not only from the toggle at the far end of the top bar.
            <button
              type="button"
              onClick={() => setLogOpen(true)}
              aria-expanded={false}
              className="flex h-9 shrink-0 items-center gap-2 border-t border-border bg-sidebar px-6 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              <ChevronUp aria-hidden className="size-3.5" />
              Exchange log
              <span className="mono rounded bg-muted px-1.5 py-0.5 text-2xs">{runsTotal}</span>
              <span className="ml-auto">Open</span>
            </button>
          )}
        </div>
      </div>
    </LabProviders>
  );
}
