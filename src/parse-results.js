// Turning a promptfoo result file into the two numbers this tool reasons about:
// how many cases passed, and whether anything ran at all.

/**
 * Read promptfoo's `--output <file>` JSON into a phase result.
 *
 * `total > 0` is load-bearing and is the reason this is its own function. When
 * every case dies on a provider 401, promptfoo reports
 * `{successes: 0, failures: 0, errors: 0}` — an auth rejection does not always
 * increment the errors bucket. Read naively, that is "zero failures", which
 * arithmetic happily scores as a pass, and in THIS tool would score as a
 * null-prompt collapse to zero: a spectacular fake DISCRIMINATING verdict from a
 * run that never reached the model.
 */
export function parseResultsJson(json) {
  const stats = json?.results?.stats;
  if (!stats) {
    return {
      measured: false,
      pass: 0,
      fail: 0,
      errors: 0,
      total: 0,
      failedCases: [],
    };
  }
  const pass = stats.successes ?? 0;
  const fail = stats.failures ?? 0;
  const errors = stats.errors ?? 0;
  const total = pass + fail + errors;

  // Which cases failed. A bare "4/6" gives no handle on what moved, and the
  // per-run JSON is usually a temp file that dies with the CI runner.
  const failedCases = [];
  for (const res of json?.results?.results ?? []) {
    if (res?.success === false) {
      failedCases.push({
        description:
          res?.testCase?.description ?? res?.description ?? "(unnamed case)",
        error: res?.error ? String(res.error).slice(0, 200) : null,
      });
    }
  }

  return { measured: total > 0, pass, fail, errors, total, failedCases };
}

/** First provider/runtime error in a result file, for surfacing why a run measured nothing. */
export function firstError(json) {
  const res = (json?.results?.results ?? []).find((r) => r?.error);
  return res?.error ? String(res.error).slice(0, 300) : null;
}
