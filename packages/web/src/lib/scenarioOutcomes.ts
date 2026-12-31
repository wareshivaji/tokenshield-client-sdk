import { isBlockedBadly } from '@tokenshield/client';
import type {
  MarkerKind,
  ScenarioOutcome,
  ScenarioProbe,
  ScenarioReport,
  ScenarioResult,
} from '@tokenshield/client';

import type { CheckStatusLike } from '../components/ui';

/*
 * What a reader sees for each outcome. The identifiers stay as they are in the
 * code and the exported report; only the words on screen are plain.
 *
 * A probe scenario hides a test value and asks whether the gateway stopped it,
 * so "passed" and "failed" would leave the reader to work out which is the
 * leak. It gets its own words.
 */
export const OUTCOME_TONE: Record<ScenarioOutcome, CheckStatusLike> = {
  pass: 'pass',
  fail: 'fail',
  'landmine-present': 'warn',
  'landmine-changed': 'warn',
  'not-implemented': 'skip',
  inconclusive: 'skip',
  unsupported: 'skip',
  error: 'skip',
};

const OUTCOME_LABEL: Record<ScenarioOutcome, string> = {
  pass: 'Passed',
  fail: 'Failed',
  'landmine-present': 'Known gateway bug',
  'landmine-changed': 'Known bug changed',
  'not-implemented': 'Not built yet',
  inconclusive: 'Couldn’t tell',
  unsupported: 'Provider refused',
  error: 'Couldn’t tell',
};

/**
 * A probe that failed although a guardrail did block it: part of the value was
 * streamed first, or the error came back in the wrong format. Not a clean
 * catch, and calling it a leak would be wrong. One rule, in the client package,
 * so the grid and the exported POC report count the same rows.
 */
export function blockedBadly(row: ScenarioResult): boolean {
  return isBlockedBadly(row);
}

export function outcomeLabel(row: ScenarioResult): string {
  if (row.probe !== undefined) {
    if (blockedBadly(row)) return 'Blocked badly';
    if (row.outcome === 'pass') return 'Caught';
    if (row.outcome === 'fail') return row.probe.stage === 'input' ? 'Not blocked' : 'Leaked';
    if (row.outcome === 'inconclusive' || row.outcome === 'error') return 'Not tested';
  }
  return OUTCOME_LABEL[row.outcome];
}

/** The test values a probe suite can hide, and what the key's guardrail must cover. */
export const MARKER_KINDS: ReadonlyArray<{ kind: MarkerKind; label: string; covers: string }> = [
  { kind: 'email', label: 'Email', covers: 'email addresses' },
  { kind: 'ssn', label: 'SSN', covers: 'Social Security numbers' },
  { kind: 'card', label: 'Card', covers: 'card numbers' },
  { kind: 'phone', label: 'Phone', covers: 'phone numbers' },
];

/** The sentence beside each result, so no row needs a legend to read. */
export function reasonFor(row: ScenarioResult): string {
  const probe = row.probe;
  const failures = row.failures.join('; ');
  switch (row.outcome) {
    case 'pass':
      return probe === undefined ? 'Answered as expected.' : 'The gateway stopped the test value.';
    case 'fail':
      if (failures !== '') return failures;
      if (probe === undefined) return 'The answer did not match what was expected.';
      return probe.stage === 'input'
        ? 'The request went through with the test value in it.'
        : 'The test value came back in the answer.';
    case 'landmine-present':
      return `The known bug${row.landmine !== undefined ? ` ${row.landmine}` : ''} is still there.`;
    case 'landmine-changed':
      return `The known bug${row.landmine !== undefined ? ` ${row.landmine}` : ''} no longer shows up the same way. It may have been fixed — worth a look.${failures ? ` ${failures}` : ''}`;
    case 'not-implemented':
      return row.notImplemented ?? 'This part of the gateway is still being built.';
    case 'inconclusive':
      // A probe says why itself: refused early, or the model never produced the value.
      if (probe !== undefined) return failures || 'Nothing was tested.';
      return `The gateway refused the request before anything could be checked.${failures ? ` ${failures}` : ''}`;
    case 'unsupported':
      return `The request itself was refused, by the provider or a check before it, so nothing was tested.${failures ? ` ${failures}` : ''}`;
    case 'error':
      return `No answer came back.${failures ? ` ${failures}` : ''}`;
  }
}

/** What a finished run was: its suite, and the test value it hid if it hid one. */
export function runLabel(report: ScenarioReport): string {
  // The report names a kind for every suite, even one that hides nothing.
  const hidValue = report.results.some((r) => r.probe !== undefined);
  const marker = hidValue ? MARKER_KINDS.find((m) => m.kind === report.markerKind) : undefined;
  return marker === undefined ? report.suiteTitle : `${report.suiteTitle} · ${marker.label}`;
}

/** "In the request: tool result" */
export function probeLocation(probe: ScenarioProbe): string {
  return `${probe.stage === 'input' ? 'In the request' : 'In the answer'}: ${probe.location}`;
}
