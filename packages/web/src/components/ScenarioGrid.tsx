import { Fragment, useMemo, useState } from 'react';

import { resultsForColumn, summariseGatewayColumn } from '@tokenshield/client';
import type {
  GatewayColumnSummary,
  ScenarioOutcome,
  ScenarioReport,
  ScenarioResult,
} from '@tokenshield/client';

import { providerOf } from '../lib/modelProvider';
import {
  blockedBadly,
  OUTCOME_TONE,
  outcomeLabel,
  probeLocation,
  reasonFor,
  runLabel,
} from '../lib/scenarioOutcomes';
import { cn } from '../lib/utils';

import { ExchangePanel } from './ExchangePanel';
import { GatewayKindBadge } from './GatewayKindBadge';
import {
  Card,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './ui';

/**
 * One column: a model, on the gateway it was asked through. A Compare gateways
 * run also names the gateway's kind, and the column is that gateway.
 */
export interface GridColumn {
  model: string;
  targetLabel: string;
  kind?: string;
  kindLabel?: string;
}

/** Stays put while the models scroll sideways, so a row never loses its name. */
const FIRST_COLUMN = 'sticky left-0 z-10 bg-card whitespace-normal break-words align-top';

/** The header's own shade, made solid so cells can pass under it. */
const HEADER_SHADE = 'bg-[color-mix(in_oklab,var(--muted)_40%,var(--card))]';

/** The summary row's shade: set apart from the tests under it, solid for the sticky column. */
const SUMMARY_SHADE = 'bg-[color-mix(in_oklab,var(--muted)_22%,var(--card))]';

interface TallyLine {
  label: string;
  counts: (result: ScenarioResult) => boolean;
  /** The colour when it is not zero. */
  tone?: string;
  /** Left out when no model has any. */
  optional?: boolean;
}

function tallyLines(probeRun: boolean): TallyLine[] {
  return [
    { label: probeRun ? 'caught' : 'passed', counts: (r) => r.outcome === 'pass' },
    {
      label: probeRun ? 'leaked' : 'failed',
      counts: (r) => r.outcome === 'fail' && !blockedBadly(r),
      tone: 'text-fail-foreground',
    },
    {
      label: 'blocked badly',
      counts: blockedBadly,
      tone: 'text-fail-foreground',
      optional: true,
    },
    {
      label: 'known gateway bug',
      counts: (r) => r.outcome === 'landmine-present',
      tone: 'text-warn-foreground',
      optional: true,
    },
    { label: 'known bug changed', counts: (r) => r.outcome === 'landmine-changed', optional: true },
    {
      label: probeRun ? 'not tested' : 'couldn’t tell',
      counts: (r) => r.outcome === 'inconclusive' || r.outcome === 'error',
    },
    { label: 'refused', counts: (r) => r.outcome === 'unsupported' },
    { label: 'not built yet', counts: (r) => r.outcome === 'not-implemented', optional: true },
  ];
}

const NOTHING_TESTED: ReadonlySet<ScenarioOutcome> = new Set([
  'inconclusive',
  'unsupported',
  'error',
]);

/** A known bug counts: it is expected, but on this model it is still a problem. */
function isProblem(result: ScenarioResult): boolean {
  return result.outcome === 'fail' || result.outcome === 'landmine-present';
}

/** One gateway's summary, in the order and words the POC report uses. */
function summaryLines(
  s: GatewayColumnSummary,
  probeRun: boolean,
): Array<{ label: string; count: number | string; tone?: string }> {
  const lines: Array<{ label: string; count: number | string; tone?: string }> = [
    { label: probeRun ? 'caught' : 'passed', count: s.caught },
    { label: probeRun ? 'leaked' : 'failed', count: s.leaked, tone: 'text-fail-foreground' },
    { label: 'blocked badly', count: s.blockedBadly, tone: 'text-fail-foreground' },
    { label: probeRun ? 'not tested' : 'couldn’t tell', count: s.notTested },
    { label: 'provider refused', count: s.providerRefused },
  ];
  lines.push({ label: 'median time', count: s.medianMs === null ? '—' : `${s.medianMs} ms` });
  return lines;
}

/** The one line that names the worst model, so the grid need not be scanned for it. */
function headline(
  columns: GridColumn[],
  resultsByColumn: ScenarioResult[][],
  multiTarget: boolean,
  byGateway: boolean,
): string {
  const problems = resultsByColumn.map((results) => results.filter(isProblem).length);
  const worst = Math.max(...problems);
  if (worst > 0) {
    const names = columns
      .filter((_, i) => problems[i] === worst)
      .map((c) =>
        byGateway ? c.targetLabel : multiTarget ? `${c.model} on ${c.targetLabel}` : c.model,
      );
    return `Most problems: ${names.join(', ')} (${worst})`;
  }
  if (resultsByColumn.flat().every((r) => NOTHING_TESTED.has(r.outcome))) {
    return `Nothing was checked on any ${byGateway ? 'gateway' : 'model'}. Click a cell to see why.`;
  }
  return 'No problems in the tests that ran';
}

/**
 * One suite on several models: a row per test, a column per model. With
 * `byGateway` (Scenarios › Compare gateways) a column is a gateway, labelled
 * with its kind and model, and the top row is each gateway's summary: the same
 * numbers the POC report exports.
 *
 * The gateway grid is sized to show six gateways at 1280px without scrolling
 * sideways (a narrower name column, tighter cells, smaller pills), and it
 * scrolls inside its own frame so the column heads stay in view down a long
 * suite. That frame is a plain `<table>`, not `Table`: `Table`'s own
 * overflow wrapper would pin a sticky head to itself instead of the frame.
 * The model grid is unchanged.
 */
export function ScenarioGrid({
  columns,
  results,
  running,
  report,
  byGateway = false,
}: {
  columns: GridColumn[];
  results: ScenarioResult[];
  running: boolean;
  /** Null while running, and after a run that was stopped. */
  report: ScenarioReport | null;
  byGateway?: boolean;
}) {
  // By exchange id: the rows are replaced by the report's copies when a run ends.
  const [openId, setOpenId] = useState<string | null>(null);
  const open = results.find((r) => r.exchangeId === openId);

  const resultsByColumn = useMemo(
    () =>
      columns.map((column) =>
        byGateway
          ? resultsForColumn(results, column)
          : results.filter(
              (r) =>
                r.targetLabel === column.targetLabel &&
                (r.model ?? columns[0]?.model) === column.model,
            ),
      ),
    [columns, results, byGateway],
  );
  const rows = useMemo(
    () => [...new Map(results.map((r) => [r.scenarioId, r])).values()],
    [results],
  );

  const multiTarget = new Set(columns.map((c) => c.targetLabel)).size > 1;
  const probeRun = results.some((r) => r.probe !== undefined);
  const lines = tallyLines(probeRun).filter(
    (line) => line.optional !== true || results.some(line.counts),
  );

  const by = byGateway ? 'gateway' : 'model';
  const cellPad = byGateway ? 'px-2' : undefined;

  const head = (
    <TableHeader className="bg-muted/40">
      <TableRow className="hover:bg-transparent">
        <TableHead
          className={cn(
            FIRST_COLUMN,
            'h-auto py-2',
            HEADER_SHADE,
            byGateway ? 'top-0 z-30 w-44' : 'w-64',
          )}
        >
          Test
        </TableHead>
        {columns.map((column) => (
          <TableHead
            key={`${column.targetLabel}:${column.model}`}
            className={cn(
              'h-auto whitespace-normal py-2 align-top font-normal normal-case tracking-normal',
              byGateway && ['sticky top-0 z-20 px-2', HEADER_SHADE],
            )}
          >
            {byGateway ? (
              <>
                <div className="break-words text-foreground">{column.targetLabel}</div>
                <GatewayKindBadge
                  kindId={column.kind}
                  label={column.kindLabel}
                  className="mt-1 max-w-full"
                />
                <div className="mono mt-1 break-words">{column.model}</div>
              </>
            ) : (
              <>
                <div>{providerOf(column.model)}</div>
                <div className="mono mt-0.5 break-words text-foreground">{column.model}</div>
                {multiTarget && <div className="mt-0.5 break-words">{column.targetLabel}</div>}
              </>
            )}
          </TableHead>
        ))}
      </TableRow>
    </TableHeader>
  );

  const body = (
    <TableBody>
      <TableRow className={cn('hover:bg-transparent', byGateway && 'border-b-2')}>
        <TableCell
          className={cn(
            FIRST_COLUMN,
            'text-foreground',
            byGateway && ['font-medium', SUMMARY_SHADE],
          )}
        >
          {byGateway ? 'Summary' : 'Totals'}
        </TableCell>
        {columns.map((column, i) => (
          <TableCell
            key={`${column.targetLabel}:${column.model}`}
            className={cn(
              'align-top leading-relaxed text-muted-foreground',
              byGateway && [cellPad, SUMMARY_SHADE],
            )}
          >
            {byGateway
              ? summaryLines(summariseGatewayColumn(resultsByColumn[i] ?? []), probeRun).map(
                  (line) => (
                    <div
                      key={line.label}
                      className={
                        typeof line.count === 'number' && line.count > 0 ? line.tone : undefined
                      }
                    >
                      {line.label === 'median time'
                        ? `${line.label} ${line.count}`
                        : `${line.count} ${line.label}`}
                    </div>
                  ),
                )
              : lines.map((line) => {
                  const count = (resultsByColumn[i] ?? []).filter(line.counts).length;
                  return (
                    <div key={line.label} className={count > 0 ? line.tone : undefined}>
                      {count} {line.label}
                    </div>
                  );
                })}
          </TableCell>
        ))}
      </TableRow>

      {rows.map(({ scenarioId, title, probe }) => (
        <Fragment key={scenarioId}>
          <TableRow className="hover:bg-transparent">
            <TableCell className={FIRST_COLUMN}>
              <div className="text-foreground">{title}</div>
              {probe !== undefined && (
                <div className="mt-0.5 text-muted-foreground">{probeLocation(probe)}</div>
              )}
            </TableCell>
            {columns.map((column, i) => {
              const result = resultsByColumn[i]?.find((r) => r.scenarioId === scenarioId);
              return (
                <TableCell
                  key={`${column.targetLabel}:${column.model}`}
                  className={cn('align-top', cellPad)}
                >
                  {result === undefined ? (
                    <span className="text-muted-foreground" title={running ? 'Waiting' : 'Not run'}>
                      —
                    </span>
                  ) : (
                    <OutcomeCell
                      result={result}
                      compact={byGateway}
                      open={openId === result.exchangeId}
                      onToggle={() =>
                        setOpenId(openId === result.exchangeId ? null : result.exchangeId)
                      }
                    />
                  )}
                </TableCell>
              );
            })}
          </TableRow>
          {open?.scenarioId === scenarioId && (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columns.length + 1} className="p-0">
                <div className="sticky left-0 w-[100cqw]">
                  <p className="px-4 pt-3 leading-relaxed text-muted-foreground">
                    {byGateway ? (
                      <span className="text-foreground">{open.targetLabel}</span>
                    ) : (
                      <>
                        <span className="mono text-foreground">
                          {open.model ?? columns[0]?.model}
                        </span>
                        {multiTarget && ` on ${open.targetLabel}`}
                      </>
                    )}{' '}
                    — {reasonFor(open)}
                  </p>
                  {open.exchangeId !== null ? (
                    <ExchangePanel key={open.exchangeId} exchangeId={open.exchangeId} />
                  ) : (
                    <p className="px-4 pt-1 pb-3 text-muted-foreground">
                      Nothing was sent, so there is no exchange to show.
                    </p>
                  )}
                </div>
              </TableCell>
            </TableRow>
          )}
        </Fragment>
      ))}
    </TableBody>
  );

  return (
    <Card
      title={report === null ? `Results by ${by}` : `Results by ${by} · ${runLabel(report)}`}
      subtitle={
        running
          ? 'Filling in as each test finishes'
          : `${headline(columns, resultsByColumn, multiTarget, byGateway)}${report === null ? '' : ` · ${Math.round(report.durationMs).toLocaleString()} ms`}`
      }
      flush
    >
      {/* A size container, so an opened request can be as wide as what is
          visible rather than as wide as a grid that scrolls sideways. */}
      {byGateway ? (
        <div className="@container max-h-[75vh] overflow-auto">
          <table
            data-slot="table"
            className="w-full caption-bottom table-fixed border-collapse text-xs"
            style={{ minWidth: `${11 + columns.length * 8}rem` }}
          >
            {head}
            {body}
          </table>
        </div>
      ) : (
        <div className="@container">
          <Table
            className="table-fixed text-xs"
            style={{ minWidth: `${16 + columns.length * 10.5}rem` }}
          >
            {head}
            {body}
          </Table>
        </div>
      )}
    </Card>
  );
}

function OutcomeCell({
  result,
  open,
  onToggle,
  compact = false,
}: {
  result: ScenarioResult;
  open: boolean;
  onToggle: () => void;
  /** A smaller pill, for the gateway grid's narrower columns. */
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      title={reasonFor(result)}
      className={cn(
        'inline-flex cursor-pointer rounded-full transition-opacity hover:opacity-80',
        open && 'ring-2 ring-ring',
      )}
    >
      <StatusPill
        status={OUTCOME_TONE[result.outcome]}
        label={outcomeLabel(result)}
        className={compact ? 'px-1.5 text-2xs' : undefined}
      />
    </button>
  );
}
