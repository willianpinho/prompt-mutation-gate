import { test } from "node:test";
import assert from "node:assert/strict";
import { parseResultsJson, firstError } from "../src/parse-results.js";

const stats = (successes, failures, errors = 0) => ({
  results: { stats: { successes, failures, errors }, results: [] },
});

test("a normal run parses into pass/fail/total", () => {
  const r = parseResultsJson(stats(4, 2));
  assert.deepEqual(
    { pass: r.pass, fail: r.fail, total: r.total, measured: r.measured },
    { pass: 4, fail: 2, total: 6, measured: true },
  );
});

test("errors count toward the total so an erroring run is not a silent pass", () => {
  const r = parseResultsJson(stats(3, 0, 2));
  assert.equal(r.total, 5);
  assert.equal(r.errors, 2);
});

test("a run where every case died is NOT measured", () => {
  // The exact shape a provider 401 produces: parseable, zeroed, and meaningless.
  // Reading it as "0 passed" would report a total collapse and a fake verdict.
  const r = parseResultsJson(stats(0, 0, 0));
  assert.equal(r.measured, false);
  assert.equal(r.total, 0);
});

test("missing stats is not measured either", () => {
  assert.equal(parseResultsJson({}).measured, false);
  assert.equal(parseResultsJson(null).measured, false);
});

test("failed case descriptions are captured for the report", () => {
  const json = {
    results: {
      stats: { successes: 1, failures: 1, errors: 0 },
      results: [
        { success: true, testCase: { description: "ok case" } },
        { success: false, testCase: { description: "broken case" } },
      ],
    },
  };
  const r = parseResultsJson(json);
  assert.deepEqual(
    r.failedCases.map((c) => c.description),
    ["broken case"],
  );
});

test("firstError surfaces why a run measured nothing", () => {
  const json = {
    results: {
      stats: { successes: 0, failures: 0, errors: 0 },
      results: [{ error: "401 unauthorized" }],
    },
  };
  assert.match(firstError(json), /401 unauthorized/);
  assert.equal(firstError(stats(1, 0)), null);
});
