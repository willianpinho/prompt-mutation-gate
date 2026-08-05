// The experiment itself: run each config with its prompt, run it again without,
// compare. Everything model-facing goes through the injected `runner`.

import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import {
  classify,
  MIN_CASES_DEFAULT,
  summarizePhase,
  summarize,
} from "./classify.js";
import {
  DEFAULT_NULL_PROMPT,
  baselineEnv,
  nullEnv,
  usesBuilder,
  writeNullConfig,
} from "./null-prompt.js";

const stemOf = (p) => basename(p).replace(/\.(ya?ml|json|js|mjs|cjs|ts)$/i, "");

/** Run one phase `runs` times, sequentially. Replication is the point; parallelism
 *  here would let provider throttling masquerade as run-to-run variance. */
async function runPhase({
  runner,
  configPath,
  stem,
  phase,
  runs,
  env,
  onProgress,
}) {
  const out = [];
  for (let i = 0; i < runs; i++) {
    onProgress?.({ stem, phase, runIndex: i, runs });
    out.push(await runner({ configPath, stem, phase, runIndex: i, env }));
  }
  return out;
}

/**
 * The noise floor: the same config, unchanged, run N times.
 *
 * Run this before believing any delta. Model output is not deterministic even at
 * temperature 0, and LLM-graded assertions are less deterministic still, so a
 * suite has a natural run-to-run wobble. Until you have measured that wobble,
 * a one-case difference between two runs is not a finding — it is a draw from a
 * distribution you have not looked at.
 */
export async function measureNoiseFloor({
  configs,
  runs = 3,
  runner,
  onProgress,
}) {
  const results = [];
  for (const configPath of configs) {
    const stem = stemOf(configPath);
    const base = dirname(resolve(configPath));
    const phase = await runPhase({
      runner,
      configPath,
      stem,
      phase: "baseline",
      runs,
      env: baselineEnv({ baseDir: base }),
      onProgress,
    });
    const summary = summarizePhase(phase);
    results.push({
      stem,
      configPath,
      ...summary,
      min: summary.samples.length ? Math.min(...summary.samples) : null,
      max: summary.samples.length ? Math.max(...summary.samples) : null,
      stable: summary.spread === 0,
      errors: phase.filter((r) => r.error).map((r) => r.error),
    });
  }
  return { runs, results };
}

/**
 * The gate. For each config: baseline runs, null-prompt runs, verdict.
 *
 * @param {object}   opts
 * @param {string[]} opts.configs        promptfoo config paths
 * @param {Function} opts.runner         see runners.js — the injectable seam
 * @param {number}   [opts.runs=1]       replications PER PHASE
 * @param {string}   [opts.promptFile]   default system prompt file (builder mode)
 * @param {string}   [opts.substituteVar] var holding the prompt (substitute mode)
 * @param {string}   [opts.nullPrompt]   the trivial prompt to swap in
 * @param {number}   [opts.minCases]     corpus size below which "no drop" is inconclusive
 * @param {boolean}  [opts.skipWiringCheck] bypass the builder-reference guard
 */
export async function runMutationGate({
  configs,
  runner,
  runs = 1,
  promptFile,
  substituteVar,
  nullPrompt = DEFAULT_NULL_PROMPT,
  minCases = MIN_CASES_DEFAULT,
  skipWiringCheck = false,
  strict = false,
  onProgress,
}) {
  if (!configs?.length) throw new Error("no configs given");
  if (typeof runner !== "function")
    throw new Error("a runner function is required");

  const results = [];
  for (const configPath of configs) {
    const stem = stemOf(configPath);
    const abs = resolve(configPath);
    const baseDir = dirname(abs);
    results.push(
      await gateOne({
        configPath,
        abs,
        baseDir,
        stem,
        runner,
        runs,
        promptFile,
        substituteVar,
        nullPrompt,
        minCases,
        skipWiringCheck,
        onProgress,
      }),
    );
  }
  return { runs, minCases, results, ...summarize(results, { strict }) };
}

async function gateOne({
  configPath,
  abs,
  baseDir,
  stem,
  runner,
  runs,
  promptFile,
  substituteVar,
  nullPrompt,
  minCases,
  skipWiringCheck,
  onProgress,
}) {
  // Decide how the prompt will be removed BEFORE spending a single call, and
  // refuse to run an experiment that cannot remove it. A gate that runs the same
  // config twice and calls the result a verdict is the failure mode worth the
  // most care here.
  let nullConfigPath = configPath;
  let wiring;
  try {
    if (substituteVar) {
      const written = await writeNullConfig({
        configPath: abs,
        varName: substituteVar,
        nullText: nullPrompt,
      });
      nullConfigPath = written.file;
      wiring = `substitute-var:${substituteVar} (${written.replaced} occurrence${written.replaced === 1 ? "" : "s"})`;
    } else {
      if (!skipWiringCheck && !usesBuilder(readFileSync(abs, "utf8"))) {
        throw new Error(
          `${basename(configPath)} does not reference mutation-prompt.cjs, so setting ` +
            `PROMPT_MUTATION_NULL would change nothing and both runs would be identical. ` +
            `Wire the builder into "prompts:", or use --substitute-var <name> if your prompt ` +
            `arrives as a promptfoo var. --skip-wiring-check overrides this.`,
        );
      }
      wiring = "builder";
    }
  } catch (err) {
    return {
      stem,
      configPath,
      verdict: "ERRORED",
      reason: "wiring",
      conclusive: false,
      delta: null,
      cases: 0,
      noiseFloor: null,
      notes: [err.message],
      baseline: null,
      nullPrompt: null,
    };
  }

  const baselineRuns = await runPhase({
    runner,
    configPath,
    stem,
    phase: "baseline",
    runs,
    env: baselineEnv({ promptFile, baseDir }),
    onProgress,
  });
  const nullRuns = await runPhase({
    runner,
    configPath: nullConfigPath,
    stem,
    phase: "null",
    runs,
    env: nullEnv({ nullText: nullPrompt, baseDir }),
    onProgress,
  });

  const baseline = summarizePhase(baselineRuns);
  const nulled = summarizePhase(nullRuns);
  const verdict = classify({ baseline, nullPrompt: nulled, minCases });

  return {
    stem,
    configPath,
    wiring,
    ...verdict,
    baseline,
    nullPrompt: nulled,
    errors: [...baselineRuns, ...nullRuns]
      .filter((r) => r.error)
      .map((r) => r.error),
  };
}
