#!/usr/bin/env node
// CLI. Deliberately thin — argument parsing, then a call into src/index.js and a
// print. Any behaviour that lives here instead of in the library is behaviour an
// embedding harness cannot reach.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  createPromptfooRunner,
  createReplayRunner,
  formatNoiseReport,
  formatReport,
  measureNoiseFloor,
  runMutationGate,
  MIN_CASES_DEFAULT,
} from "../src/index.js";

const HELP = `prompt-mutation-gate — does your agent's system prompt actually do anything?

  Runs a promptfoo eval twice: once as written, once with the system prompt
  replaced by "You are a helpful assistant." If the score does not drop, the
  suite is measuring the base model, not your prompt.

USAGE
  prompt-mutation-gate run   <config...> [options]
  prompt-mutation-gate noise <config...> [options]

COMMANDS
  run      baseline vs null-prompt, with a verdict per config
  noise    baseline only, N times — the run-to-run spread. Do this first.

OPTIONS
  --runs N              replications per phase (default 1; 3 is the useful minimum)
  --prompt <file>       system prompt file, when the config does not name one
  --substitute-var <k>  the config carries the prompt in this promptfoo var
  --null-prompt <text>  replacement prompt (default "You are a helpful assistant.")
  --min-cases N         corpus size below which "no drop" is inconclusive (default ${MIN_CASES_DEFAULT})
  --replay <dir>        replay recorded results instead of calling a model
  --promptfoo <path>    path to the promptfoo binary
  --concurrency N       promptfoo --max-concurrency (default 4)
  --strict              exit 1 on a non-discriminating or errored config
  --json                machine-readable output
  --skip-wiring-check   run even if the config does not reference mutation-prompt.cjs
  -h, --help            this text
  -v, --version

EXIT CODES
  0  advisory (default), or strict with nothing blocking
  1  strict, and at least one config was non-discriminating or errored
  2  usage or setup error — nothing was measured

TRY IT WITHOUT A KEY
  npm install && npm run example
`;

function parseArgs(argv) {
  const opts = {
    configs: [],
    runs: 1,
    minCases: MIN_CASES_DEFAULT,
    concurrency: 4,
  };
  const takesValue = new Set([
    "--runs",
    "--prompt",
    "--substitute-var",
    "--null-prompt",
    "--min-cases",
    "--replay",
    "--promptfoo",
    "--concurrency",
  ]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (takesValue.has(a)) {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      if (a === "--runs") opts.runs = Number(v);
      else if (a === "--prompt") opts.promptFile = v;
      else if (a === "--substitute-var") opts.substituteVar = v;
      else if (a === "--null-prompt") opts.nullPrompt = v;
      else if (a === "--min-cases") opts.minCases = Number(v);
      else if (a === "--replay") opts.replay = v;
      else if (a === "--promptfoo") opts.promptfooBin = v;
      else if (a === "--concurrency") opts.concurrency = Number(v);
    } else if (a === "--strict") opts.strict = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--skip-wiring-check") opts.skipWiringCheck = true;
    else if (a.startsWith("-")) throw new Error(`unknown option: ${a}`);
    else opts.configs.push(a);
  }
  if (!Number.isInteger(opts.runs) || opts.runs < 1)
    throw new Error("--runs must be a positive integer");
  if (!Number.isInteger(opts.minCases) || opts.minCases < 1)
    throw new Error("--min-cases must be a positive integer");
  return opts;
}

function version() {
  const here = dirname(fileURLToPath(import.meta.url));
  return JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8"))
    .version;
}

function progress({ stem, phase, runIndex, runs }) {
  if (process.env.PROMPT_MUTATION_QUIET) return;
  process.stderr.write(
    `  running ${stem} [${phase}] ${runIndex + 1}/${runs}\n`,
  );
}

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0];

  if (
    !command ||
    command === "-h" ||
    command === "--help" ||
    command === "help"
  ) {
    process.stdout.write(HELP);
    process.exit(command ? 0 : 2);
  }
  if (command === "-v" || command === "--version") {
    process.stdout.write(`${version()}\n`);
    process.exit(0);
  }
  if (command !== "run" && command !== "noise") {
    process.stderr.write(`unknown command: ${command}\n\n${HELP}`);
    process.exit(2);
  }

  const opts = parseArgs(argv.slice(1));
  if (!opts.configs.length) {
    process.stderr.write("no promptfoo config given\n\n" + HELP);
    process.exit(2);
  }

  const runner = opts.replay
    ? createReplayRunner({ dir: opts.replay })
    : createPromptfooRunner({
        promptfooBin: opts.promptfooBin,
        maxConcurrency: opts.concurrency,
      });

  if (!opts.json) {
    process.stdout.write(`=== prompt-mutation-gate ${version()} ===\n`);
    process.stdout.write(
      `mode: ${opts.replay ? "replay (recorded results — no model calls)" : "live (promptfoo)"}\n` +
        `runs per phase: ${opts.runs}\n\n`,
    );
  }

  if (command === "noise") {
    const report = await measureNoiseFloor({
      configs: opts.configs,
      runs: opts.runs,
      runner,
      onProgress: opts.json ? undefined : progress,
    });
    process.stdout.write(
      opts.json ? JSON.stringify(report, null, 2) : formatNoiseReport(report),
    );
    process.stdout.write("\n");
    process.exit(0);
  }

  const report = await runMutationGate({
    configs: opts.configs,
    runner,
    runs: opts.runs,
    promptFile: opts.promptFile,
    substituteVar: opts.substituteVar,
    nullPrompt: opts.nullPrompt,
    minCases: opts.minCases,
    skipWiringCheck: opts.skipWiringCheck,
    strict: opts.strict,
    onProgress: opts.json ? undefined : progress,
  });

  process.stdout.write(
    opts.json ? JSON.stringify(report, null, 2) : formatReport(report),
  );
  process.stdout.write("\n");
  if (!opts.json && !opts.strict && report.blocking > 0) {
    process.stdout.write(
      "\nadvisory mode: exiting 0. Use --strict to fail CI on the above.\n",
    );
  }
  process.exit(report.exitCode);
}

main().catch((err) => {
  process.stderr.write(`prompt-mutation-gate: ${err.message}\n`);
  process.exit(2);
});
