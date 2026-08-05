# Recorded fixtures

Synthetic promptfoo result files, hand-built to exercise the gate without a model
call. No real evaluation output, no real code, no real anything — they were
written to demonstrate two specific verdicts:

- `strict-reviewer--baseline--*` scores 6, 6, 5. Not because a run "failed", but
  because a suite of real assertions against a real model **does** wobble between
  identical runs, and a fixture set where every run agrees would teach the wrong
  lesson. That wobble is the noise floor the gate compares the delta against.
- `strict-reviewer--null--*` scores 0, 1, 0. With no system prompt there is no
  output contract, so the `starts-with: VERDICT:` assertion fails almost every
  case. The one pass in run 1 is the model happening to open with the right token.
- `tiny-suite--*` scores 2/2 in every run of both phases, which is exactly the
  shape that produces an INCONCLUSIVE verdict rather than a verdict about the
  prompt.

File naming is `<config-stem>--<baseline|null>--<run-index>.json`, which is what
`createReplayRunner` reads. To record your own, point `promptfoo eval --output` at
files named this way.

The numbers the tool prints from these files are computed at run time, not stored
here. Nothing in this directory hard-codes a verdict.
