// How the system prompt gets replaced for the second run.
//
// Two mechanisms, because promptfoo configs get the system prompt to the model in
// two different ways:
//
//   BUILDER MODE  — the config's `prompts:` points at this package's
//                   mutation-prompt.cjs, which reads the prompt file and swaps it
//                   when PROMPT_MUTATION_NULL is set. Nothing is rewritten.
//
//   SUBSTITUTE MODE — the system prompt reaches the model as the CONTENT of a
//                   promptfoo var (`vars: { system: file://prompt.md }`). The null
//                   run gets a temp copy of the config with that var's value
//                   replaced by the trivial prompt.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

export const DEFAULT_NULL_PROMPT = "You are a helpful assistant.";

/** Env that flips the builder into null mode. */
export function nullEnv({ nullText = DEFAULT_NULL_PROMPT, baseDir } = {}) {
  return {
    PROMPT_MUTATION_NULL: "1",
    PROMPT_MUTATION_NULL_TEXT: nullText,
    ...(baseDir ? { PROMPT_MUTATION_BASE_DIR: baseDir } : {}),
  };
}

/** Env for the untouched baseline run. */
export function baselineEnv({ promptFile, baseDir } = {}) {
  return {
    ...(promptFile ? { PROMPT_MUTATION_PROMPT_FILE: promptFile } : {}),
    ...(baseDir ? { PROMPT_MUTATION_BASE_DIR: baseDir } : {}),
  };
}

/**
 * Replace a named var's value throughout a parsed promptfoo config.
 *
 * Returns the number of places replaced. Zero is a hard error upstream and not a
 * warning: if the var is not there, the null run is byte-identical to the
 * baseline, scores identically, and the tool reports NON-DISCRIMINATING — telling
 * someone their prompt is inert on the strength of an experiment that never
 * removed it. A silent no-op here is the worst bug this tool could have.
 */
export function substituteVar(doc, varName, nullText) {
  let replaced = 0;
  const swap = (vars) => {
    if (vars && Object.prototype.hasOwnProperty.call(vars, varName)) {
      vars[varName] = nullText;
      replaced++;
    }
  };
  swap(doc?.defaultTest?.vars);
  for (const t of doc?.tests ?? []) swap(t?.vars);
  return replaced;
}

/**
 * Write a null-prompt copy of a config to a temp file.
 * `file://` prompt references are absolutised because the copy does not live next
 * to the original, and a relative reference would resolve against the temp dir.
 */
export async function writeNullConfig({
  configPath,
  varName,
  nullText = DEFAULT_NULL_PROMPT,
}) {
  const { load, dump } = await loadYaml();
  const doc = load(readFileSync(configPath, "utf8")) ?? {};
  const replaced = substituteVar(doc, varName, nullText);
  if (replaced === 0) {
    throw new Error(
      `--substitute-var ${varName}: that var does not appear in ${basename(configPath)} ` +
        `(checked defaultTest.vars and every tests[].vars). The null run would be identical ` +
        `to the baseline, which would report a false NON-DISCRIMINATING verdict. ` +
        `Check the var name, or use builder mode instead.`,
    );
  }
  const dir = mkdtempSync(join(tmpdir(), "prompt-mutation-gate-cfg-"));
  const file = join(dir, `null--${basename(configPath)}`);
  writeFileSync(file, dump(doc));
  return { file, replaced };
}

/**
 * Does this config actually route through the builder?
 *
 * Same reasoning as the zero-replacement guard: in builder mode the null switch is
 * an env var, and an env var nobody reads changes nothing. Without this check, a
 * config that forgot to reference mutation-prompt.cjs produces two identical runs
 * and a confident, wrong verdict.
 */
export function usesBuilder(configText) {
  return configText.includes("mutation-prompt.cjs");
}

async function loadYaml() {
  const mod = await import("js-yaml");
  const yaml = mod.default ?? mod;
  return { load: yaml.load, dump: yaml.dump };
}
