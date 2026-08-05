import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const CLI = join(ROOT, "bin", "cli.js");

function cli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    cwd: ROOT,
    env: { ...process.env, PROMPT_MUTATION_QUIET: "1" },
  });
  // `flat` collapses whitespace so assertions about prose survive line wrapping —
  // the report wraps at a column, and a test that breaks when a sentence rewraps
  // is testing the formatter's arithmetic instead of what the tool said.
  return {
    code: r.status,
    out: r.stdout,
    err: r.stderr,
    flat: r.stdout.replace(/\s+/g, " "),
  };
}

test("the shipped example runs from the CLI and produces both verdicts", () => {
  const r = cli([
    "run",
    "example/strict-reviewer.yaml",
    "example/tiny-suite.yaml",
    "--replay",
    "example/fixtures",
    "--runs",
    "3",
  ]);
  assert.equal(r.code, 0);
  assert.match(r.out, /strict-reviewer\s+DISCRIMINATING/);
  assert.match(r.out, /tiny-suite\s+INCONCLUSIVE/);
  assert.match(
    r.out,
    /cases 2/,
    "the case count must appear next to the verdict",
  );
  assert.match(
    r.out,
    /summary: 1 discriminating, 0 non-discriminating, 1 inconclusive, 0 errored/,
  );
});

test("--json emits a parseable report", () => {
  const r = cli([
    "run",
    "example/tiny-suite.yaml",
    "--replay",
    "example/fixtures",
    "--runs",
    "3",
    "--json",
  ]);
  assert.equal(r.code, 0);
  const report = JSON.parse(r.out);
  assert.equal(report.results[0].verdict, "INCONCLUSIVE");
  assert.equal(report.results[0].cases, 2);
  assert.equal(report.runs, 3);
});

test("the noise command reports the spread and names the smallest believable drop", () => {
  const r = cli([
    "noise",
    "example/strict-reviewer.yaml",
    "--replay",
    "example/fixtures",
    "--runs",
    "3",
  ]);
  assert.equal(r.code, 0);
  assert.match(r.out, /spread 1/);
  assert.match(r.flat, /smallest drop worth believing/);
});

test("a single-run report says out loud that it is not conclusive", () => {
  const r = cli([
    "run",
    "example/strict-reviewer.yaml",
    "--replay",
    "example/fixtures",
    "--runs",
    "1",
  ]);
  assert.equal(r.code, 0);
  assert.match(r.flat, /not conclusive/);
  assert.match(r.flat, /re-run with --runs 3/);
});

test("a bad option exits 2 rather than silently measuring something else", () => {
  const r = cli(["run", "example/tiny-suite.yaml", "--nonsense"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /unknown option/);
});

test("--runs 0 is rejected", () => {
  const r = cli([
    "run",
    "example/tiny-suite.yaml",
    "--replay",
    "example/fixtures",
    "--runs",
    "0",
  ]);
  assert.equal(r.code, 2);
  assert.match(r.err, /--runs must be a positive integer/);
});

test("no config is a usage error, not an empty pass", () => {
  const r = cli(["run"]);
  assert.equal(r.code, 2);
});

test("--help works and --version reports the package version", () => {
  assert.equal(cli(["--help"]).code, 0);
  const v = cli(["--version"]);
  assert.equal(v.code, 0);
  assert.match(v.out.trim(), /^\d+\.\d+\.\d+$/);
});
