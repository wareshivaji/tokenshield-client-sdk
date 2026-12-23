/**
 * Byte-compare every scenario: TypeScript against the engine's generated copy.
 *
 * `/api/scenarios/run` has no dry-run mode, so unlike `/api/prompts/run` its
 * bodies cannot be gated through `lab diff` without spending. This is the free
 * deterministic equivalent, in four parts:
 *
 *  1. Bodies. Build every body on both sides with the SAME context and compare,
 *     once per marker in MARKERS - the only values a run ever swaps in. This
 *     guards the substitution `engine/scenario_bodies.py` rests on: the model
 *     sentinels are whole values and the marker sentinels substrings. A
 *     scenario that spliced the model into longer text, or that changed the
 *     marker itself (so the engine would send the stand-in), shows up here as
 *     a difference rather than as a confusing runtime failure months later.
 *  2. Expectations and flags, so a changed `expect` cannot go unnoticed.
 *  3. The suite metadata `/api/scenarios/suites` serves, `probe` included.
 *  4. MARKERS itself, variants included, on each side.
 *
 * Parts 2 and 3 are what catch a forgotten regeneration. After changing any
 * suite, from this folder:
 *
 *   npm run build -w packages/client
 *   node scripts/gen-scenario-bodies.mjs --out ../tokenshield-lab-engine/engine/scenario_data.py
 *   node scripts/scenario-body-parity.mjs
 *
 * Exit 0 identical, 1 diverged, 2 could not run.
 */
import { execFileSync } from 'node:child_process';
import { MARKERS, SUITES } from '../packages/client/dist/index.js';
import { scenarioBodies, suiteMeta } from './scenario-data.mjs';

// The model names are deliberately not the defaults. The markers are the real
// ones, each in turn: a body may JSON-encode the marker inside a tool call's
// arguments, which is exact for these four (nothing in them needs escaping) and
// would not be for a made-up value with a quote in it.
const CTXS = Object.entries(MARKERS).map(([kind, m]) => ({
  kind,
  model: 'test-model-1.2',
  embedModel: 'embed-model-3.4',
  marker: m.marker,
  markerRecipe: m.recipe,
  markerVariants: m.variants,
}));

const tsBodies = scenarioBodies(SUITES, CTXS[0]);
const ts = {
  bodies: Object.fromEntries(
    CTXS.flatMap((ctx) =>
      Object.entries(scenarioBodies(SUITES, ctx)).map(([id, sc]) => [`${ctx.kind}/${id}`, sc.body]),
    ),
  ),
  expects: Object.fromEntries(
    Object.entries(tsBodies).map(([id, sc]) => {
      const { body: _body, ...rest } = sc;
      return [id, rest];
    }),
  ),
  suites: suiteMeta(SUITES),
  markers: MARKERS,
};

const PY = `
import json, sys
sys.path.insert(0, r"../tokenshield-lab-engine")
from engine.cases import SUITES
from engine.scenario_bodies import SCENARIO_BODIES, resolve_body
from engine.scenarios import MARKERS
print(json.dumps({
    "bodies": {ctx["kind"] + "/" + sid: resolve_body(sc["body"], ctx["model"], ctx["embedModel"],
                                                     ctx["marker"], ctx["markerRecipe"],
                                                     ctx["markerVariants"])
               for ctx in json.loads(sys.argv[1]) for sid, sc in SCENARIO_BODIES.items()},
    "expects": {sid: {k: v for k, v in sc.items() if k != "body"}
                for sid, sc in SCENARIO_BODIES.items()},
    "suites": SUITES,
    "markers": MARKERS,
}))
`;

/** `python3`, `python`, then the Windows launcher, whichever runs. */
function runPython() {
  const errors = [];
  for (const [cmd, ...pre] of [['python3'], ['python'], ['py', '-3']]) {
    try {
      return execFileSync(cmd, [...pre, '-c', PY, JSON.stringify(CTXS)], {
        encoding: 'utf8',
        cwd: new URL('..', import.meta.url),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      errors.push(`${cmd}: ${error.message.split('\n')[0]}`);
    }
  }
  throw new Error(errors.join('; '));
}

let py;
try {
  py = JSON.parse(runPython());
} catch (error) {
  console.error('scenario-body-parity: could not run the Python side:', error.message);
  process.exit(2);
}

const diffs = [];
for (const part of ['bodies', 'expects', 'markers']) {
  const ids = [...new Set([...Object.keys(ts[part]), ...Object.keys(py[part])])].sort();
  for (const id of ids) {
    const a = JSON.stringify(ts[part][id]);
    const b = JSON.stringify(py[part][id]);
    if (a !== b) diffs.push({ id: `${part}: ${id}`, a, b });
  }
}
const suiteIds = [...new Set([...ts.suites, ...py.suites].map((s) => s.id))];
for (const id of suiteIds) {
  const a = JSON.stringify(ts.suites.find((s) => s.id === id));
  const b = JSON.stringify(py.suites.find((s) => s.id === id));
  if (a !== b) diffs.push({ id: `suite metadata: ${id}`, a, b });
}
const order = (suites) => JSON.stringify(suites.map((s) => s.id));
if (order(ts.suites) !== order(py.suites)) {
  diffs.push({ id: 'suite order', a: order(ts.suites), b: order(py.suites) });
}

const count = Object.keys(tsBodies).length;
if (diffs.length === 0) {
  console.log(
    `scenario-body-parity: identical — ${count} bodies × ${CTXS.length} markers, ${suiteIds.length} suites`,
  );
  process.exit(0);
}
console.error(
  `scenario-body-parity: DIVERGED in ${diffs.length} place(s). Regenerate (see the top of this file).`,
);
for (const d of diffs) {
  console.error(`  ${d.id}\n    ts: ${d.a}\n    py: ${d.b}`);
}
process.exit(1);
