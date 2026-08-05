// Public API.
//
// The CLI in bin/cli.js is a thin caller of exactly these exports and has no
// logic of its own. That is on purpose: a host harness embedding this package
// should be able to reach everything the CLI reaches, so the two can never drift
// into different behaviour, and so adopting the package never means giving up a
// harness's own promptfoo invocation (inject a `runner` instead).
//
//   import { runMutationGate, createPromptfooRunner, formatReport } from "prompt-mutation-gate";
//
//   const report = await runMutationGate({
//     configs: ["evals/my-agent.yaml"],
//     runner: createPromptfooRunner(),   // or your own: ({configPath, phase, env}) => PhaseRun
//     runs: 3,
//   });
//   console.log(formatReport(report));

export { runMutationGate, measureNoiseFloor } from "./gate.js";
export {
  classify,
  summarize,
  summarizePhase,
  median,
  spread,
  isMeasured,
  MIN_CASES_DEFAULT,
} from "./classify.js";
export {
  createPromptfooRunner,
  createReplayRunner,
  resolvePromptfoo,
} from "./runners.js";
export { parseResultsJson, firstError } from "./parse-results.js";
export {
  DEFAULT_NULL_PROMPT,
  substituteVar,
  writeNullConfig,
  usesBuilder,
  nullEnv,
  baselineEnv,
} from "./null-prompt.js";
export { formatReport, formatNoiseReport } from "./report.js";
