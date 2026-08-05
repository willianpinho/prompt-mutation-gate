# prompt-mutation-gate

**Does your agent's system prompt actually do anything?**

Run your eval suite twice: once as written, once with the system prompt replaced by
`You are a helpful assistant.` If the score does not drop, the suite is measuring the
base model, not your prompt.

That is the whole idea. It is cheap, it is falsifiable, and it tends to be
uncomfortable — a suite that scores identically with and without the thing under test
was never testing that thing.

- **Status: maintained.** See [Maintained, not frozen](#maintained-not-frozen).
- Node 20+. Wraps [promptfoo](https://promptfoo.dev). MIT.

---

## Quickstart

No API key, no account. The example replays recorded result files, so every number
below is computed at run time from data in `example/fixtures/`:

```console
$ npm install && npm run example
```

```
=== prompt-mutation-gate 0.1.0 ===
mode: replay (recorded results — no model calls)
runs per phase: 3

strict-reviewer  DISCRIMINATING
  cases 6   baseline 6/6 [6 6 5]   null-prompt 0/6 [0 1 0]   drop 6   noise floor 1
    Removing the prompt cost 6 of 6 cases, against a run-to-run spread of 1. The drop is
    larger than the suite's own instability, so these cases are measuring the prompt
    rather than the base model.

tiny-suite       INCONCLUSIVE  (low-test-power; not conclusive)
  cases 2   baseline 2/2 [2 2 2]   null-prompt 2/2 [2 2 2]   drop 0   noise floor 0
    2 test cases is below the 5-case minimum. A suite this small, sitting at its
    ceiling, has no room to show a drop — so "the score held" is evidence about the
    tests, not about the prompt. Add cases that the base model should fail before
    concluding anything here.

summary: 1 discriminating, 0 non-discriminating, 1 inconclusive, 0 errored
```

To run the same two examples against a real model, set `ANTHROPIC_API_KEY`, install
promptfoo, and drop the `--replay` flag:

```console
$ npm install -D promptfoo
$ export ANTHROPIC_API_KEY=...
$ npm run example:live
```

The two example configs are in `example/`. Both use deterministic assertions only —
no LLM judge, so no second credential, and no judge variance stacked on top of the
subject's.

---

## Measure the noise floor first

**This is not optional garnish. Without a noise floor, no delta means anything.**

Model output is not deterministic even at temperature 0, and LLM-graded assertions are
less deterministic still. A suite has a natural run-to-run wobble, and until you have
measured it you cannot tell a regression from a coin flip.

On the system this tool was extracted from, a single run reported a config dropping
from 4/4 to 3/4 — a clean-looking regression. The same config, unchanged, contradicted
it twenty minutes later. No code change, no prompt change, no model change. The
"regression" was the suite's own variance, and acting on it would have meant editing a
prompt to fix a bug that did not exist.

So measure the wobble before you interpret anything:

```console
$ npm run example:noise
# equivalently, against your own suite:
# prompt-mutation-gate noise evals/my-agent.yaml --runs 3
```

```
=== prompt-mutation-gate 0.1.0 ===
mode: replay (recorded results — no model calls)
runs per phase: 3

noise floor over 3 unchanged runs per config

VARY strict-reviewer  cases 6  runs [6 6 5]  median 6  min 5  max 6  spread 1
STBL tiny-suite       cases 2  runs [2 2 2]  median 2  min 2  max 2  spread 0

  The suite moves by up to 1 case between identical runs. Any mutation delta of 1 or
  less is indistinguishable from that wobble, so treat 2 as the smallest drop worth
  believing.
```

The gate enforces this rather than trusting you to remember it:

- A drop **within** the measured spread is `INCONCLUSIVE`, not a finding.
- With `--runs 1` there is no spread to compare against, so no result is marked
  conclusive, regardless of how large the drop looks. Use `--runs 3` at minimum.

---

## Reading the verdicts

| Verdict              | Means                                                                    | What to do                                                                                              |
| -------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `DISCRIMINATING`     | Removing the prompt cost more cases than the suite's own noise floor.    | Nothing. This is the healthy state.                                                                     |
| `NON-DISCRIMINATING` | The score held, across a corpus large enough for that to mean something. | Harden the cases until the base model fails them — or accept that this prompt is not load-bearing here. |
| `INCONCLUSIVE`       | The experiment cannot answer the question yet.                           | Read the note. It names which of the reasons below applies.                                             |
| `ERRORED`            | Nothing ran.                                                             | Fix auth/quota/wiring. This is never a score of zero.                                                   |

`INCONCLUSIVE` has four distinct causes, and the report always names which one:

- **`low-test-power`** — the score held, but the corpus is below `--min-cases`
  (default 5). See below; this is the most important behaviour in the tool.
- **`within-noise`** — the score dropped, but by no more than the baseline's own
  run-to-run spread.
- **`unreplicated-drop`** — a real-looking drop from a single run. Re-run with
  `--runs 3`.
- **`baseline-at-floor`** — the suite already scores 0 with the prompt in place. There
  is no headroom for removing it to make anything worse.

### The tool will not tell you your prompt is worthless

A suite with very few cases, all passing, has no room to show a drop. Even a prompt
doing real work cannot demonstrate it, because there is nothing left to lose. Reporting
that as "your prompt does nothing" points the blame at the wrong artifact.

This is not hypothetical. On the source system, **every** config that came back
non-discriminating had exactly two test cases — the smallest corpus in the set. The
honest finding was weak test power, not a set of useless prompts.

So: below `--min-cases`, a non-drop is `INCONCLUSIVE`, never `NON-DISCRIMINATING`, and
the case count is printed next to every verdict so you can never read one without the
other. Raise the bar with `--min-cases 8` if your cases are cheap; lower it if you know
what you are doing.

---

## Using it on your own config

The tool has to be able to actually remove your system prompt. There are two ways to
wire that up, and it refuses to run if neither is in place — a run that silently fails
to remove the prompt would produce two identical scores and report your prompt as inert.

### Builder mode (recommended)

Point your promptfoo config at the bundled prompt builder:

```yaml
prompts:
  - file://node_modules/prompt-mutation-gate/mutation-prompt.cjs

defaultTest:
  vars:
    system_prompt_file: ./my-agent.md # YAML frontmatter is stripped

tests:
  - vars:
      input: "the task input"
    assert:
      - type: starts-with
        value: "VERDICT:"
```

```console
$ prompt-mutation-gate run evals/my-agent.yaml --runs 3
```

The builder puts your prompt file's body in the `system` message and `vars.input` in
the `user` message. On the null run it swaps the system message and changes nothing
else — same model, same temperature, same cases, same assertions.

### Substitute mode

If your system prompt already reaches the model as the content of a promptfoo var:

```yaml
defaultTest:
  vars:
    system: file://./my-agent.md
```

```console
$ prompt-mutation-gate run evals/my-agent.yaml --substitute-var system --runs 3
```

The null run gets a temp copy of your config with that var replaced. If the var is not
found, the tool errors instead of running — an experiment that did not remove the
prompt must never produce a verdict about the prompt.

### CI

```console
$ prompt-mutation-gate run evals/*.yaml --runs 3 --strict
```

Advisory by default (always exit 0). `--strict` exits 1 on `NON-DISCRIMINATING` and on
`ERRORED`. It deliberately does **not** fail on `INCONCLUSIVE`: a flaky provider or a
thin corpus is a reason to say something, not a reason to block a correct change.

---

## Programmatic API

The CLI is a thin caller of these exports and has no logic of its own.

```js
import {
  runMutationGate,
  createPromptfooRunner,
  formatReport,
  classify,
} from "prompt-mutation-gate";

const report = await runMutationGate({
  configs: ["evals/my-agent.yaml"],
  runner: createPromptfooRunner(),
  runs: 3,
});

console.log(formatReport(report));
process.exit(report.exitCode);
```

**`runner` is the important seam.** It is any async function
`({ configPath, stem, phase, runIndex, env }) => { pass, fail, errors, total, measured }`.
Supply your own and the gate's classification, noise-floor handling and reporting work
against your existing eval invocation — your gateway, your credentials, your
concurrency, your grader wiring — without adopting this package's subprocess handling.
`createReplayRunner({ dir })` reads recorded result files, which is how the example runs
with no key and how most of the test suite avoids spending tokens.

`classify()` is pure and exported on its own, if all you want is the verdict logic.

---

## Honest limits

- **It measures whether the suite can detect the prompt, not whether the prompt is
  good.** A `DISCRIMINATING` verdict means your cases respond to your prompt. It says
  nothing about whether the prompt is the right prompt.
- **The null prompt is one particular mutation.** Replacing the whole system prompt
  tells you it matters in aggregate; it does not tell you which paragraph is carrying
  the weight. Section-level ablation is a different (and more expensive) experiment.
- **Pass counts are coarse.** A case that stays green while one of its assertions
  regresses is invisible here. Case-level counts are what promptfoo reports most
  reliably across versions, so that is what this reasons about.
- **The noise floor is measured, not modelled.** Three runs give you a range, not a
  confidence interval. Treat it as a floor for believing a delta, not as statistics.
- **LLM-judge assertions widen the noise floor** by stacking the judge's variance on
  the subject's. If your mutation results are mushy, that is the first thing to look at.
- **Whether a corpus is "big enough" is a judgement call**, and `--min-cases 5` is a
  default, not a theorem. It is deliberately conservative in the direction of refusing
  to accuse a prompt.

---

## Maintained, not frozen

**This repository is maintained.** Issues and pull requests are read and answered, bugs
in the verdict logic are treated as real bugs, and breaking changes get a major version.

That is a deliberate commitment rather than the default: a private evaluation harness
depends on this package (see below), so it has a consumer whose breakage is felt
directly. If that ever stops being true, this section changes to say so rather than
quietly decaying — silence sets a maintenance expectation and collects the debt anyway.

## Lineage

This is a generalization of the mutation mode of the author's private
agent-evaluation harness, where the idea was originally built and measured. The private
version is bound to one repository's layout: a fixed config directory, agent definitions
at known paths, and that harness's own credential resolution. None of that is here.
This package takes a promptfoo config and a prompt file and works for anyone.

It is a derivation, not a copy, and it was designed so it cannot drift from its source:
the private harness's own promptfoo invocation plugs into the `runner` seam described
above, so it can consume this package as a dependency and delete its private copy of the
logic. Divergence between the two is prevented by construction rather than detected
after the fact — which is the only version of that promise worth making, since a public
copy maintained by hand-syncing is a copy that has already drifted.
