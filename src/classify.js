// Verdict logic for the mutation gate. Pure functions, no I/O, no model calls —
// so the interesting judgement calls are testable without spending a token.

/**
 * Minimum number of test cases before "the score did not drop" is allowed to mean
 * anything about the prompt.
 *
 * This threshold exists because of a specific failure mode, and it is the most
 * important line in this file. On the system this tool was derived from, EVERY
 * config that came back non-discriminating had exactly 2 test cases — the
 * smallest corpus in the set. Two cases pinned at the ceiling have no room to
 * show a drop: even a prompt that is doing real work cannot demonstrate it,
 * because there is no headroom to lose. Reporting that as "your prompt does
 * nothing" is a false accusation aimed at the wrong artifact. The finding was
 * about the tests.
 */
export const MIN_CASES_DEFAULT = 5;

/** Lower-middle median. No interpolation: a pass COUNT is an integer, and 2.5
 *  passing cases is not a thing. */
export function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  if (!s.length) return null;
  return s[Math.floor((s.length - 1) / 2)];
}

/** Spread of a sample, or null when there is no replication to measure it with. */
export function spread(nums) {
  if (!Array.isArray(nums) || nums.length < 2) return null;
  return Math.max(...nums) - Math.min(...nums);
}

/**
 * Did this phase measure anything at all?
 *
 * `parsed` is not the same question. When every case dies on a provider 401 or a
 * rate limit, the runner still returns a well-formed record of having measured
 * nothing — zero successes, zero failures, zero errors. That parses cleanly and
 * scores as a perfect zero, which downstream reads as a catastrophic drop and
 * reports as DISCRIMINATING. A gate that announces a verdict without having
 * measured is worse than no gate: it manufactures confidence.
 */
export function isMeasured(phase) {
  return Boolean(phase) && (phase.total ?? 0) > 0;
}

/**
 * Collapse the runs of one phase (baseline or null) into a single summary.
 * Unmeasured runs are DROPPED, never averaged in — an errored run is not
 * evidence of a low score, it is the absence of evidence.
 */
export function summarizePhase(runs) {
  const measured = (runs ?? []).filter(isMeasured);
  const samples = measured.map((r) => r.pass);
  return {
    measured: measured.length > 0,
    runs: (runs ?? []).length,
    measuredRuns: measured.length,
    erroredRuns: (runs ?? []).length - measured.length,
    pass: median(samples) ?? 0,
    samples,
    total: measured[0]?.total ?? 0,
    spread: spread(samples),
    failedCases: measured.flatMap((r) => r.failedCases ?? []),
  };
}

/**
 * The verdict for one config.
 *
 * Four outcomes, deliberately, because collapsing them is how this tool would
 * start lying:
 *
 *   DISCRIMINATING     — the score dropped when the prompt was removed. The
 *                        prompt is carrying weight the base model does not.
 *   NON-DISCRIMINATING — the score held, AND the suite had enough cases for that
 *                        to mean something. These cases measure the base model.
 *   INCONCLUSIVE       — the experiment cannot answer the question yet: too few
 *                        cases, no headroom, or a delta inside the noise floor.
 *   ERRORED            — nothing ran. Not a result.
 */
export function classify({
  baseline,
  nullPrompt,
  minCases = MIN_CASES_DEFAULT,
}) {
  const notes = [];
  const cases = baseline?.total ?? 0;
  const replicated =
    (baseline?.measuredRuns ?? 0) >= 2 && (nullPrompt?.measuredRuns ?? 0) >= 2;

  if (!baseline?.measured || !nullPrompt?.measured) {
    const which = !baseline?.measured ? "baseline" : "null-prompt";
    return {
      verdict: "ERRORED",
      reason: "nothing-measured",
      conclusive: false,
      delta: null,
      cases,
      noiseFloor: null,
      notes: [
        `The ${which} phase executed zero test cases, so nothing was measured. ` +
          `Check provider auth, quota, and the config itself, then re-run. ` +
          `This is not a score of zero — it is the absence of a score.`,
      ],
    };
  }

  if (baseline.total !== nullPrompt.total) {
    notes.push(
      `Case counts differ between phases (baseline ${baseline.total}, null-prompt ` +
        `${nullPrompt.total}). The two runs did not execute the same suite, so the ` +
        `delta compares different things.`,
    );
  }

  const delta = baseline.pass - nullPrompt.pass;
  const noiseFloor = baseline.spread;
  const base = {
    delta,
    cases,
    noiseFloor,
    baselinePass: baseline.pass,
    nullPass: nullPrompt.pass,
  };

  // No headroom: the suite is already failing WITH the prompt in place. A drop
  // cannot be observed from the floor, and a non-drop says nothing.
  if (baseline.pass === 0) {
    notes.push(
      `The baseline scores 0/${cases} — the suite fails even with the prompt in ` +
        `place. There is no headroom for removing the prompt to make anything worse. ` +
        `Fix the suite (or the prompt) before reading this as a verdict.`,
    );
    return {
      ...base,
      verdict: "INCONCLUSIVE",
      reason: "baseline-at-floor",
      conclusive: false,
      notes,
    };
  }

  if (delta <= 0) {
    // The honesty rule. A small corpus that held its score is a statement about
    // test power, and must never be reported as a statement about the prompt.
    if (cases < minCases) {
      notes.push(
        `${cases} test case${cases === 1 ? "" : "s"} is below the ${minCases}-case minimum. ` +
          `A suite this small, sitting at its ceiling, has no room to show a drop — so ` +
          `"the score held" is evidence about the tests, not about the prompt. Add cases ` +
          `that the base model should fail before concluding anything here.`,
      );
      return {
        ...base,
        verdict: "INCONCLUSIVE",
        reason: "low-test-power",
        conclusive: false,
        notes,
      };
    }
    notes.push(
      `Removing the prompt did not lower the score across ${cases} cases. These cases ` +
        `are measuring the base model, not the prompt. Either harden the cases until ` +
        `the base model fails them, or accept that this prompt is not load-bearing here.`,
    );
    if (!replicated) {
      notes.push(
        `Only ${baseline.measuredRuns} measured run per phase — re-run with --runs 3 ` +
          `to confirm the score is stable before acting on this.`,
      );
    }
    return {
      ...base,
      verdict: "NON-DISCRIMINATING",
      reason: "no-drop",
      conclusive: replicated,
      notes,
    };
  }

  // The score dropped. Is the drop bigger than the suite's own run-to-run wobble?
  if (noiseFloor === null) {
    notes.push(
      `Single run per phase: a delta of ${delta} has no noise floor to be compared ` +
        `against, so it is a signal, not a result. Re-run with --runs 3.`,
    );
    return {
      ...base,
      verdict: "DISCRIMINATING",
      reason: "unreplicated-drop",
      conclusive: false,
      notes,
    };
  }
  if (delta <= noiseFloor) {
    notes.push(
      `The drop (${delta}) does not exceed the baseline's own run-to-run spread ` +
        `(${noiseFloor}). The same config scored ${baseline.samples.join(", ")} across ` +
        `unchanged runs, so a delta this size is indistinguishable from noise.`,
    );
    return {
      ...base,
      verdict: "INCONCLUSIVE",
      reason: "within-noise",
      conclusive: false,
      notes,
    };
  }
  notes.push(
    `Removing the prompt cost ${delta} of ${cases} cases, against a run-to-run spread of ` +
      `${noiseFloor}. The drop is larger than the suite's own instability, so these cases ` +
      `are measuring the prompt rather than the base model.`,
  );
  if (cases < minCases) {
    notes.push(
      `The drop is real but the corpus is small (${cases} cases, below the ` +
        `${minCases}-case minimum). The direction is trustworthy; the magnitude is not.`,
    );
  }
  return {
    ...base,
    verdict: "DISCRIMINATING",
    reason: "drop-exceeds-noise",
    conclusive: true,
    notes,
  };
}

/** Roll per-config verdicts into counts plus the strict-mode exit decision. */
export function summarize(results, { strict = false } = {}) {
  const counts = {
    DISCRIMINATING: 0,
    "NON-DISCRIMINATING": 0,
    INCONCLUSIVE: 0,
    ERRORED: 0,
  };
  for (const r of results) counts[r.verdict] = (counts[r.verdict] ?? 0) + 1;
  // Strict fails on the thing the gate is for (a prompt proven inert) and on a run
  // that measured nothing. INCONCLUSIVE never fails a build: a flaky provider or a
  // thin corpus is not a reason to block a correct change — it is a reason to say so.
  const blocking = counts["NON-DISCRIMINATING"] + counts.ERRORED;
  return { counts, blocking, exitCode: strict && blocking > 0 ? 1 : 0 };
}
