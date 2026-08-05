import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classify,
  median,
  spread,
  summarizePhase,
  summarize,
} from "../src/classify.js";

const phase = (samples, total, opts = {}) =>
  summarizePhase(
    samples.map((pass) => ({
      pass,
      total,
      fail: total - pass,
      errors: 0,
      ...opts,
    })),
  );

test("median takes the lower-middle value and never interpolates", () => {
  assert.equal(median([3, 4]), 3);
  assert.equal(median([1, 5, 3]), 3);
  assert.equal(median([]), null);
});

test("spread needs at least two samples to exist", () => {
  assert.equal(spread([4]), null);
  assert.equal(spread([4, 4, 4]), 0);
  assert.equal(spread([3, 4, 6]), 3);
});

test("summarizePhase drops unmeasured runs instead of averaging them in", () => {
  const s = summarizePhase([
    { pass: 6, total: 6 },
    { pass: 0, total: 0 }, // provider died: measured nothing
    { pass: 6, total: 6 },
  ]);
  assert.deepEqual(
    s.samples,
    [6, 6],
    "a zero-case run must not become a zero score",
  );
  assert.equal(s.pass, 6);
  assert.equal(s.erroredRuns, 1);
  assert.equal(s.measuredRuns, 2);
});

test("a drop bigger than the noise floor is DISCRIMINATING and conclusive", () => {
  const r = classify({
    baseline: phase([6, 6, 5], 6),
    nullPrompt: phase([1, 0, 1], 6),
  });
  assert.equal(r.verdict, "DISCRIMINATING");
  assert.equal(r.conclusive, true);
  assert.equal(r.delta, 5);
  assert.equal(r.noiseFloor, 1);
});

test("a drop inside the noise floor is INCONCLUSIVE, not a finding", () => {
  // Baseline wobbles by 2 between identical runs; the null run is 1 lower.
  const r = classify({
    baseline: phase([6, 4, 5], 6),
    nullPrompt: phase([4, 4, 4], 6),
  });
  assert.equal(r.verdict, "INCONCLUSIVE");
  assert.equal(r.reason, "within-noise");
  assert.equal(r.conclusive, false);
});

test("a single-run drop is reported but explicitly not conclusive", () => {
  const r = classify({ baseline: phase([6], 6), nullPrompt: phase([1], 6) });
  assert.equal(r.verdict, "DISCRIMINATING");
  assert.equal(r.reason, "unreplicated-drop");
  assert.equal(
    r.conclusive,
    false,
    "one run per phase can never be conclusive",
  );
  assert.equal(r.noiseFloor, null);
});

test("an adequate corpus that does not drop IS reported non-discriminating", () => {
  const r = classify({
    baseline: phase([8, 8, 8], 8),
    nullPrompt: phase([8, 8, 8], 8),
  });
  assert.equal(r.verdict, "NON-DISCRIMINATING");
  assert.equal(r.conclusive, true);
});

test("a TINY corpus that does not drop is never called non-discriminating", () => {
  // The honesty rule. Same non-drop as the test above, but only 2 cases: the
  // finding is that the suite has no power, not that the prompt is inert.
  const r = classify({
    baseline: phase([2, 2, 2], 2),
    nullPrompt: phase([2, 2, 2], 2),
  });
  assert.equal(r.verdict, "INCONCLUSIVE");
  assert.equal(r.reason, "low-test-power");
  assert.notEqual(r.verdict, "NON-DISCRIMINATING");
  assert.match(
    r.notes.join(" "),
    /evidence about the tests, not about the prompt/,
  );
  assert.equal(r.cases, 2, "case count must travel with the verdict");
});

test("minCases is configurable and moves the honesty threshold", () => {
  const args = {
    baseline: phase([3, 3, 3], 3),
    nullPrompt: phase([3, 3, 3], 3),
  };
  assert.equal(classify({ ...args }).verdict, "INCONCLUSIVE");
  assert.equal(
    classify({ ...args, minCases: 3 }).verdict,
    "NON-DISCRIMINATING",
  );
});

test("a baseline already at zero has no headroom to lose", () => {
  const r = classify({
    baseline: phase([0, 0, 0], 5),
    nullPrompt: phase([0, 0, 0], 5),
  });
  assert.equal(r.verdict, "INCONCLUSIVE");
  assert.equal(r.reason, "baseline-at-floor");
});

test("a phase that measured nothing is ERRORED, never a score of zero", () => {
  // The failure this guards: an all-401 run parses as 0 cases, which naive
  // arithmetic reads as a total collapse and reports as a spectacular success.
  const r = classify({
    baseline: phase([6, 6, 6], 6),
    nullPrompt: summarizePhase([{ pass: 0, total: 0 }]),
  });
  assert.equal(r.verdict, "ERRORED");
  assert.notEqual(r.verdict, "DISCRIMINATING");
  assert.match(r.notes.join(" "), /absence of a score/);
});

test("mismatched case counts between phases are called out", () => {
  const r = classify({
    baseline: phase([6, 6, 6], 6),
    nullPrompt: phase([5, 5, 5], 5),
  });
  assert.match(r.notes.join(" "), /did not execute the same suite/);
});

test("strict blocks on inert and errored configs, never on inconclusive", () => {
  const mk = (verdict) => ({ verdict });
  assert.equal(summarize([mk("DISCRIMINATING")], { strict: true }).exitCode, 0);
  assert.equal(summarize([mk("INCONCLUSIVE")], { strict: true }).exitCode, 0);
  assert.equal(
    summarize([mk("NON-DISCRIMINATING")], { strict: true }).exitCode,
    1,
  );
  assert.equal(summarize([mk("ERRORED")], { strict: true }).exitCode, 1);
  assert.equal(
    summarize([mk("NON-DISCRIMINATING")], { strict: false }).exitCode,
    0,
    "advisory by default",
  );
});
