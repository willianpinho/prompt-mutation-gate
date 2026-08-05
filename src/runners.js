// Runners: the seam between "decide what to run" and "actually run it".
//
// Everything above this file works on a runner function with the signature
//
//   async ({ configPath, stem, phase, runIndex, env }) => PhaseRun
//
// where PhaseRun is `{ pass, fail, errors, total, measured, failedCases, raw }`.
//
// That seam is deliberate. It is what lets a host harness with its own promptfoo
// invocation — its own gateway, credentials, concurrency and grader wiring —
// consume this package's classification and reporting without adopting its
// subprocess handling. It is also what makes the whole gate testable, and what
// makes the recorded-fixture mode possible without a mocking library.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseResultsJson, firstError } from "./parse-results.js";

const EMPTY = {
  measured: false,
  pass: 0,
  fail: 0,
  errors: 0,
  total: 0,
  failedCases: [],
};

/**
 * Run configs for real by shelling out to the promptfoo CLI.
 *
 * `--no-cache` is not optional here: this tool runs the same config twice on
 * purpose, and a cache would serve the baseline's answers to the null-prompt run
 * and report a perfectly inert prompt as discriminating.
 */
export function createPromptfooRunner({
  promptfooBin = resolvePromptfoo(),
  maxConcurrency = 4,
  timeoutMs = 600000,
  env: baseEnv = process.env,
} = {}) {
  if (!promptfooBin) {
    throw new Error(
      "promptfoo not found. Install it (`npm i -D promptfoo`) or pass --promptfoo <path>. " +
        "To try this tool without a model key, use --replay example/fixtures.",
    );
  }
  const outDir = mkdtempSync(join(tmpdir(), "prompt-mutation-gate-"));

  return async function runPromptfoo({
    configPath,
    stem,
    phase,
    runIndex,
    env = {},
  }) {
    const out = join(outDir, `${stem}--${phase}--${runIndex}.json`);
    const args = [
      "eval",
      "--config",
      configPath,
      "--no-cache",
      "--no-table",
      "--max-concurrency",
      String(maxConcurrency),
      "--output",
      out,
    ];
    const r = spawnSync(promptfooBin, args, {
      encoding: "utf8",
      windowsHide: true,
      timeout: timeoutMs,
      env: { ...baseEnv, ...env },
    });
    const raw = `${r.stdout || ""}\n${r.stderr || ""}`.trim();

    if (!existsSync(out)) {
      return { ...EMPTY, raw, error: "promptfoo wrote no output file" };
    }
    let json;
    try {
      json = JSON.parse(readFileSync(out, "utf8"));
    } catch {
      return { ...EMPTY, raw, error: "promptfoo output was not valid JSON" };
    }
    const parsed = parseResultsJson(json);
    return { ...parsed, raw, error: parsed.measured ? null : firstError(json) };
  };
}

/**
 * Replay pre-recorded promptfoo output instead of calling a model.
 *
 * This is how the example runs with no API key and no account: the fixtures are
 * synthetic promptfoo result files, and every number the tool prints from them is
 * really computed, not hard-coded. It is also how the noise-floor story is
 * demonstrable — the three recorded baseline runs of the example do not all agree,
 * because in reality they do not.
 *
 * Files are read from `<dir>/<stem>--<phase>--<runIndex>.json`.
 */
export function createReplayRunner({ dir }) {
  return async function runReplay({ stem, phase, runIndex }) {
    const file = join(dir, `${stem}--${phase}--${runIndex}.json`);
    if (!existsSync(file)) {
      return {
        ...EMPTY,
        raw: "",
        error: `no fixture at ${file} (replay mode needs one file per run; try --runs 3)`,
      };
    }
    const json = JSON.parse(readFileSync(file, "utf8"));
    const parsed = parseResultsJson(json);
    return {
      ...parsed,
      raw: `replayed ${file}`,
      error: parsed.measured ? null : firstError(json),
    };
  };
}

/** Locate a promptfoo binary: explicit path, local install, then PATH. */
export function resolvePromptfoo(cwd = process.cwd()) {
  const local = join(cwd, "node_modules", ".bin", "promptfoo");
  if (existsSync(local)) return local;
  const which = spawnSync(
    process.platform === "win32" ? "where" : "which",
    ["promptfoo"],
    {
      encoding: "utf8",
      windowsHide: true,
    },
  );
  const found = (which.stdout || "").split("\n")[0].trim();
  return found || null;
}
