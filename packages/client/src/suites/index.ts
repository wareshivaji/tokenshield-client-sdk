/**
 * The probe suites: what the guardrail misses, for every provider, in what we
 * send, what comes back, and how a block is answered.
 *
 * One suite per file so several people can fill them at once. Appended to
 * `SUITES` in this order; append a new suite here, never insert one.
 */
import type { Suite } from '../scenarios.js';
import { SUITE as blockFormat } from './blockFormat.js';
import { SUITE as evasion } from './evasion.js';
import { SUITE as guardrailInput } from './guardrailInput.js';
import { SUITE as guardrailOutput } from './guardrailOutput.js';
import { SUITE as providerContract } from './providerContract.js';

export const PROBE_SUITES: readonly Suite[] = [
  guardrailInput,
  guardrailOutput,
  blockFormat,
  evasion,
  providerContract,
];
