import { ChevronDown, ChevronRight, Inbox, RefreshCw } from 'lucide-react';
import { Fragment, useState } from 'react';

import { api, asError } from '../api';
import type { LabExchange, LabExchangeSummary } from '../api';
import { cn } from '../lib/utils';
import { ExchangeDetail } from './ExchangeDetail';
import {
  Card,
  Chip,
  Empty,
  ErrorNotice,
  IconButton,
  Loading,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  VerdictLegend,
  VerdictPill,
} from './ui';

export function ExchangeLog({
  runs,
  total,
  capacity,
  onRefresh,
  onMinimize,
}: {
  runs: LabExchangeSummary[];
  total: number;
  capacity: number;
  onRefresh: () => void;
  /** Shrinks the drawer to a thin bar. */
  onMinimize?: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<LabExchange | null>(null);
  const [error, setError] = useState<Error | null>(null);

  async function toggle(id: string): Promise<void> {
    if (openId === id) {
      setOpenId(null);
      setDetail(null);
      return;
    }
    setOpenId(id);
    setDetail(null);
    setError(null);
    try {
      setDetail(await api.exchange(id));
    } catch (err) {
      setError(asError(err));
    }
  }

  return (
    <Card
      title="Exchange log"
      subtitle={`${total} of ${capacity} kept in memory · nothing is written to a database`}
      right={
        <div className="flex items-center gap-1">
          <IconButton label="Refresh the log" onClick={onRefresh} side="left">
            <RefreshCw />
          </IconButton>
          {onMinimize !== undefined && (
            <IconButton label="Minimize the log" onClick={onMinimize} side="left">
              <ChevronDown />
            </IconButton>
          )}
        </div>
      }
      flush
    >
      <div className="border-b border-border px-4 py-2">
        <VerdictLegend />
      </div>
      {runs.length === 0 ? (
        <div className="p-4">
          <Empty icon={Inbox}>No calls yet. Anything this lab sends lands here.</Empty>
        </div>
      ) : (
        <Table className="table-fixed text-xs">
          <TableHeader className="bg-muted/40">
            <TableRow>
              <TableHead className="w-8 px-0" aria-label="Open" />
              <TableHead className="w-28">Time</TableHead>
              <TableHead className="w-36">Surface</TableHead>
              <TableHead>Request</TableHead>
              <TableHead className="w-48">Target</TableHead>
              <TableHead className="w-20">Status</TableHead>
              <TableHead className="w-36">Verdict</TableHead>
              <TableHead className="w-24">Duration</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.map((run) => {
              const open = openId === run.id;
              return (
                <Fragment key={run.id}>
                  {/* `data-state="selected"` is the hook TableRow already styles, so
                      the open row carries no colour of its own. The row is the
                      disclosure, so it takes focus and Enter/Space like a button. */}
                  <TableRow
                    onClick={() => void toggle(run.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void toggle(run.id);
                      }
                    }}
                    tabIndex={0}
                    aria-expanded={open}
                    data-state={open ? 'selected' : undefined}
                    className="cursor-pointer"
                  >
                    <TableCell className="px-0 text-center">
                      <ChevronRight
                        aria-hidden
                        className={cn(
                          'inline size-3.5 text-muted-foreground transition-transform',
                          open && 'rotate-90',
                        )}
                      />
                    </TableCell>
                    <TableCell className="mono text-muted-foreground">
                      {run.startedAt.slice(11, 23)}
                    </TableCell>
                    <TableCell className="truncate text-foreground">{run.surface}</TableCell>
                    <TableCell
                      className="mono truncate text-muted-foreground"
                      title={`${run.method} ${run.path}`}
                    >
                      <span className="text-muted-foreground">{run.method}</span> {run.path}
                    </TableCell>
                    <TableCell
                      className="truncate text-muted-foreground"
                      title={`${run.profileLabel}${run.keyAlias !== null ? ` · ${run.keyAlias}` : ''}`}
                    >
                      {run.credentialKind === 'wif' && (
                        <Chip
                          tone="info"
                          className="mr-1.5"
                          title="Signed in with a workload identity"
                        >
                          WIF
                        </Chip>
                      )}
                      {run.profileLabel}
                      {run.keyAlias !== null && (
                        <span className="mono ml-1 text-muted-foreground">· {run.keyAlias}</span>
                      )}
                    </TableCell>
                    <TableCell className="mono text-foreground">{run.status ?? '—'}</TableCell>
                    <TableCell>
                      <VerdictPill kind={run.verdictKind} />
                    </TableCell>
                    <TableCell className="mono text-muted-foreground">{run.totalMs} ms</TableCell>
                  </TableRow>
                  {open && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={8} className="p-0">
                        {error !== null ? (
                          <div className="p-4">
                            <ErrorNotice
                              error={error}
                              title="Could not load this exchange"
                              compact
                            />
                          </div>
                        ) : detail === null ? (
                          <Loading>Loading the exchange…</Loading>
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
      )}
    </Card>
  );
}
