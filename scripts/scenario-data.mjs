/**
 * The scenario data the engine needs, derived from the TypeScript suites ONE
 * way, so the generator and the parity check cannot disagree about it.
 *
 *  - bodies: each scenario's request body built with a context, its
 *    expectation, its flags and its suite id (engine `SCENARIO_BODIES`);
 *  - order: each suite's scenario ids in run order (engine `SUITE_ORDER`);
 *  - suites: what /api/scenarios/suites serves, which is everything but the
 *    body and the expectation, plus `probe` so the page knows a suite needs a
 *    marker (engine `SUITES`).
 */
import { MARKERS } from '../packages/client/dist/index.js';

/** The values a body is built with for the engine; `resolve_body` puts the run's back. */
export const SENTINEL_CTX = {
  model: '__MODEL__',
  embedModel: '__EMBED_MODEL__',
  marker: '__MARKER__',
  markerRecipe: '__MARKER_RECIPE__',
  // `ctx.markerVariants.<name>` -> `__MARKER_<NAME>__`, the name in upper snake
  // case (`zeroWidth` -> `__MARKER_ZERO_WIDTH__`). Must match VARIANT_SENTINELS
  // in the engine's scenario_bodies.py.
  markerVariants: Object.fromEntries(
    Object.keys(MARKERS.email.variants).map((name) => [
      name,
      `__MARKER_${name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase()}__`,
    ]),
  ),
};

export function scenarioBodies(suites, ctx) {
  const out = {};
  for (const suite of suites) {
    for (const sc of suite.scenarios) {
      if (out[sc.id] !== undefined) {
        throw new Error(
          `scenario id "${sc.id}" is in both "${out[sc.id].suiteId}" and "${suite.id}"`,
        );
      }
      const entry = {
        id: sc.id,
        surface: sc.surface,
        spends: sc.spends,
        expect: sc.expect,
        body: sc.body === undefined ? null : (sc.body(ctx) ?? null),
      };
      // Only present on some scenarios; absent is meaningful, so it is omitted
      // rather than nulled.
      if (sc.unauthenticated !== undefined) entry.unauthenticated = sc.unauthenticated;
      if (sc.landmine !== undefined) entry.landmine = sc.landmine;
      if (sc.notImplemented !== undefined) entry.notImplemented = sc.notImplemented;
      if (sc.reference !== undefined) entry.reference = sc.reference;
      entry.suiteId = suite.id;
      out[sc.id] = entry;
    }
  }
  return out;
}

export function suiteOrder(suites) {
  return Object.fromEntries(suites.map((s) => [s.id, s.scenarios.map((sc) => sc.id)]));
}

/** Key order is part of the served contract: append, never insert. */
export function suiteMeta(suites) {
  return suites.map((suite) => ({
    id: suite.id,
    title: suite.title,
    description: suite.description,
    scenarios: suite.scenarios.map((sc) => {
      const meta = {
        id: sc.id,
        title: sc.title,
        why: sc.why,
        surface: sc.surface,
        spends: sc.spends,
        reference: sc.reference ?? 'measured',
      };
      if (sc.landmine !== undefined) meta.landmine = sc.landmine;
      if (sc.notImplemented !== undefined) meta.notImplemented = sc.notImplemented;
      if (sc.expect.probe !== undefined) {
        meta.probe = { stage: sc.expect.probe.stage, location: sc.expect.probe.location };
      }
      return meta;
    }),
  }));
}
