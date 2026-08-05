import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { runMutationGate, measureNoiseFloor } from "../src/gate.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const EXAMPLE = join(HERE, "..", "example");
const CONFIG = join(EXAMPLE, "strict-reviewer.yaml");
const FIXTURES = join(EXAMPLE, "fixtures");
const { createReplayRunner } = await import("../src/runners.js");

/** Stub runner: fixed scores per phase, no config reading, no subprocess. */
function stubRunner({ baseline, nullPrompt, total }) {
  return async ({ phase, runIndex }) => {
    const samples = phase === "baseline" ? baseline : nullPrompt;
    const pass = samples[runIndex % samples.length];
    return {
      measured: total > 0,
      pass,
      fail: total - pass,
      errors: 0,
      total,
      failedCases: [],
    };
  };
}

test("the gate reports DISCRIMINATING when removing the prompt costs real cases", async () => {
  const report = await runMutationGate({
    configs: [CONFIG],
    runner: stubRunner({
      baseline: [8, 8, 7],
      nullPrompt: [2, 1, 2],
      total: 8,
    }),
    runs: 3,
  });
  assert.equal(report.results[0].verdict, "DISCRIMINATING");
  assert.equal(report.results[0].conclusive, true);
  assert.equal(report.exitCode, 0);
});

// THE FORCED FAILURE. The tool must be able to fail, and must fail on the thing it
// exists to catch: a prompt that changes nothing across a corpus big enough to say
// so. If this test ever goes green by reporting anything other than a blocking
// NON-DISCRIMINATING, the gate has stopped being a gate.
test("an inert prompt over an adequate corpus fails the gate under --strict", async () => {
  const report = await runMutationGate({
    configs: [CONFIG],
    runner: stubRunner({
      baseline: [9, 9, 9],
      nullPrompt: [9, 9, 9],
      total: 9,
    }),
    runs: 3,
    strict: true,
  });
  assert.equal(report.results[0].verdict, "NON-DISCRIMINATING");
  assert.equal(report.blocking, 1);
  assert.equal(
    report.exitCode,
    1,
    "strict mode must exit non-zero on an inert prompt",
  );
});

test("the same inert result is advisory (exit 0) without --strict", async () => {
  const report = await runMutationGate({
    configs: [CONFIG],
    runner: stubRunner({
      baseline: [9, 9, 9],
      nullPrompt: [9, 9, 9],
      total: 9,
    }),
    runs: 3,
    strict: false,
  });
  assert.equal(report.results[0].verdict, "NON-DISCRIMINATING");
  assert.equal(report.exitCode, 0);
});

test("a small corpus never fails the gate, even in strict mode", async () => {
  // Identical numbers to the forced-failure test in shape — the ONLY difference is
  // the corpus size. It must not block, and it must not accuse the prompt.
  const report = await runMutationGate({
    configs: [CONFIG],
    runner: stubRunner({
      baseline: [2, 2, 2],
      nullPrompt: [2, 2, 2],
      total: 2,
    }),
    runs: 3,
    strict: true,
  });
  assert.equal(report.results[0].verdict, "INCONCLUSIVE");
  assert.equal(report.exitCode, 0, "weak tests must not fail someone's build");
});

test("a config that cannot have its prompt removed ERRORs instead of guessing", async () => {
  // tiny-suite.prompt.md is a prompt file, not a promptfoo config: it does not
  // reference the builder, so the null run would be identical to the baseline.
  const report = await runMutationGate({
    configs: [join(EXAMPLE, "tiny-suite.prompt.md")],
    runner: stubRunner({ baseline: [5], nullPrompt: [5], total: 5 }),
    runs: 1,
  });
  assert.equal(report.results[0].verdict, "ERRORED");
  assert.equal(report.results[0].reason, "wiring");
  assert.match(
    report.results[0].notes.join(" "),
    /both runs would be identical/,
  );
});

test("--skip-wiring-check overrides the guard for callers who know better", async () => {
  const report = await runMutationGate({
    configs: [join(EXAMPLE, "tiny-suite.prompt.md")],
    runner: stubRunner({ baseline: [8], nullPrompt: [3], total: 8 }),
    runs: 1,
    skipWiringCheck: true,
  });
  assert.equal(report.results[0].verdict, "DISCRIMINATING");
});

test("the replay runner reproduces the shipped example end to end", async () => {
  const report = await runMutationGate({
    configs: [CONFIG, join(EXAMPLE, "tiny-suite.yaml")],
    runner: createReplayRunner({ dir: FIXTURES }),
    runs: 3,
  });
  const [strict, tiny] = report.results;
  assert.equal(strict.verdict, "DISCRIMINATING");
  assert.deepEqual(strict.baseline.samples, [6, 6, 5]);
  assert.equal(strict.noiseFloor, 1);
  assert.equal(tiny.verdict, "INCONCLUSIVE");
  assert.equal(tiny.cases, 2);
});

test("measureNoiseFloor reports the spread of unchanged runs", async () => {
  const noise = await measureNoiseFloor({
    configs: [CONFIG],
    runner: createReplayRunner({ dir: FIXTURES }),
    runs: 3,
  });
  const r = noise.results[0];
  assert.deepEqual(r.samples, [6, 6, 5]);
  assert.equal(r.spread, 1);
  assert.equal(r.min, 5);
  assert.equal(r.max, 6);
  assert.equal(r.stable, false);
});

test("a missing fixture surfaces as unmeasured rather than as a zero score", async () => {
  const report = await runMutationGate({
    configs: [CONFIG],
    runner: createReplayRunner({ dir: FIXTURES }),
    runs: 9, // only 3 runs were recorded
  });
  // Runs 3..8 have no fixture. They must be dropped, not counted as 0/0 scores.
  assert.deepEqual(report.results[0].baseline.samples, [6, 6, 5]);
  assert.equal(report.results[0].baseline.erroredRuns, 6);
  assert.equal(report.results[0].verdict, "DISCRIMINATING");
});
