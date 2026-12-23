import { Fragment, useMemo, useState } from 'react';

import type { ScenarioOutcome, ScenarioReport, ScenarioResult } from '@tokenshield/client';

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

/** One column: a model, on the gateway it was asked through. */
export interface GridColumn {
  model: string;
  targetLabel: string;
}

/** Stays put while the models scroll sideways, so a row never loses its name. */
const FIRST_COLUMN = 'sticky left-0 z-10 bg-card whitespace-normal break-words align-top';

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

/** The one line that names the worst model, so the grid need not be scanned for it. */
function headline(
  columns: GridColumn[],
  resultsByColumn: ScenarioResult[][],
  multiTarget: boolean,
): string {
  const problems = resultsByColumn.map((results) => results.filter(isProblem).length);
  const worst = Math.max(...problems);
  if (worst > 0) {
    const names = columns
      .filter((_, i) => problems[i] === worst)
      .map((c) => (multiTarget ? `${c.model} on ${c.targetLabel}` : c.model));
    return `Most problems: ${names.join(', ')} (${worst})`;
  }
  if (resultsByColumn.flat().every((r) => NOTHING_TESTED.has(r.outcome))) {
    return 'Nothing was checked on any model. Click a cell to see why.';
  }
  return 'No problems in the tests that ran';
}

/** One suite on several models: a row per test, a column per model. */
export function ScenarioGrid({
  columns,
  results,
  running,
  report,
}: {
  columns: GridColumn[];
  results: ScenarioResult[];
  running: boolean;
  /** Null while running, and after a run that was stopped. */
  report: ScenarioReport | null;
}) {
  // By exchange id: the rows are replaced by the report's copies when a run ends.
  const [openId, setOpenId] = useState<string | null>(null);
  const open = results.find((r) => r.exchangeId === openId);

  const resultsByColumn = useMemo(
    () =>
      columns.map((column) =>
        results.filter(
          (r) =>
            r.targetLabel === column.targetLabel && (r.model ?? columns[0]?.model) === column.model,
        ),
      ),
    [columns, results],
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

  return (
    <Card
      title={report === null ? 'Results by model' : `Results by model · ${runLabel(report)}`}
      subtitle={
        running
          ? 'Filling in as each test finishes'
          : `${headline(columns, resultsByColumn, multiTarget)}${report === null ? '' : ` · ${Math.round(report.durationMs).toLocaleString()} ms`}`
      }
      flush
    >
      {/* A size container, so an opened request can be as wide as what is
          visible rather than as wide as a grid that scrolls sideways. */}
      <div className="@container">
        <Table
          className="table-fixed text-xs"
          style={{ minWidth: `${16 + columns.length * 10.5}rem` }}
        >
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              {/* The header's own shade, made solid so columns can pass under it. */}
              <TableHead
                className={cn(
                  FIRST_COLUMN,
                  'h-auto w-64 bg-[color-mix(in_oklab,var(--muted)_40%,var(--card))] py-2',
                )}
              >
                Test
              </TableHead>
              {columns.map((column) => (
                <TableHead
                  key={`${column.targetLabel}:${column.model}`}
                  className="h-auto whitespace-normal py-2 align-top font-normal normal-case tracking-normal"
                >
                  <div>{providerOf(column.model)}</div>
                  <div className="mono mt-0.5 break-words text-foreground">{column.model}</div>
                  {multiTarget && <div className="mt-0.5 break-words">{column.targetLabel}</div>}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow className="hover:bg-transparent">
              <TableCell className={cn(FIRST_COLUMN, 'text-foreground')}>Totals</TableCell>
              {columns.map((column, i) => (
                <TableCell
                  key={`${column.targetLabel}:${column.model}`}
                  className="align-top leading-relaxed text-muted-foreground"
                >
                  {lines.map((line) => {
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
                        className="align-top"
                      >
                        {result === undefined ? (
                          <span
                            className="text-muted-foreground"
                            title={running ? 'Waiting' : 'Not run'}
                          >
                            —
                          </span>
                        ) : (
                          <OutcomeCell
                            result={result}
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
                          <span className="mono text-foreground">
                            {open.model ?? columns[0]?.model}
                          </span>
                          {multiTarget && ` on ${open.targetLabel}`} — {reasonFor(open)}
                        </p>
                        <ExchangePanel key={open.exchangeId} exchangeId={open.exchangeId} />
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </div>
    </Card>
  );
}

function OutcomeCell({
  result,
  open,
  onToggle,
}: {
  result: ScenarioResult;
  open: boolean;
  onToggle: () => void;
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
      <StatusPill status={OUTCOME_TONE[result.outcome]} label={outcomeLabel(result)} />
    </button>
  );
}
