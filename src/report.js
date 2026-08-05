// Rendering. The rule this file follows: the verdict never appears without the
// evidence that produced it — case count, both scores, and the noise floor sit on
// the same line, so a reader cannot take "NON-DISCRIMINATING" at face value
// without also seeing that it rests on two test cases.

const pad = (s, n) => String(s).padEnd(n);
const samples = (arr) => (arr?.length ? `[${arr.join(" ")}]` : "[]");

function wrap(text, width, indent) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = "";
  for (const w of words) {
    if (line && line.length + w.length + 1 > width) {
      lines.push(line);
      line = w;
    } else {
      line = line ? `${line} ${w}` : w;
    }
  }
  if (line) lines.push(line);
  return lines.map((l) => indent + l).join("\n");
}

export function formatReport(report, { width = 88 } = {}) {
  const out = [];
  const nameW = Math.max(12, ...report.results.map((r) => r.stem.length));

  for (const r of report.results) {
    const qualifier = r.conclusive ? "" : `  (${r.reason}; not conclusive)`;
    out.push(`${pad(r.stem, nameW)}  ${r.verdict}${qualifier}`);

    // The evidence sits directly under the verdict, always. Case count included,
    // because "NON-DISCRIMINATING" and "over 2 test cases" mean very different
    // things and a reader must not be able to see one without the other.
    if (r.verdict === "ERRORED") {
      out.push("  nothing measured");
    } else {
      const noise =
        r.noiseFloor === null
          ? "not measured (single run)"
          : String(r.noiseFloor);
      out.push(
        `  cases ${r.cases}   ` +
          `baseline ${r.baseline.pass}/${r.cases} ${samples(r.baseline.samples)}   ` +
          `null-prompt ${r.nullPrompt.pass}/${r.cases} ${samples(r.nullPrompt.samples)}   ` +
          `drop ${r.delta}   noise floor ${noise}`,
      );
    }
    for (const n of r.notes ?? []) out.push(wrap(n, width - 4, "    "));
    // The runner's own error, when there is one. "Nothing was measured" is the
    // verdict; "promptfoo wrote no output file" is the reason, and without it the
    // reader has to go re-run the thing by hand to find out what broke.
    const firstErr = (r.errors ?? []).find(Boolean);
    if (firstErr) out.push(wrap(`runner: ${firstErr}`, width - 4, "    "));
    out.push("");
  }

  const c = report.counts;
  out.push(
    `summary: ${c.DISCRIMINATING} discriminating, ${c["NON-DISCRIMINATING"]} non-discriminating, ` +
      `${c.INCONCLUSIVE} inconclusive, ${c.ERRORED} errored`,
  );
  if (report.runs < 2) {
    out.push(
      wrap(
        "Every config above ran once per phase. A single-run delta has no noise floor to be " +
          "compared against and is not a conclusive result — re-run with --runs 3.",
        width - 2,
        "  ",
      ),
    );
  }
  return out.join("\n");
}

export function formatNoiseReport(report, { width = 88 } = {}) {
  const out = [`noise floor over ${report.runs} unchanged runs per config`, ""];
  const nameW = Math.max(12, ...report.results.map((r) => r.stem.length));
  for (const r of report.results) {
    if (!r.measured) {
      out.push(
        `ERR  ${pad(r.stem, nameW)}  nothing measured — ${r.errors[0] ?? "unknown"}`,
      );
      continue;
    }
    out.push(
      `${r.stable ? "STBL" : "VARY"} ${pad(r.stem, nameW)}  ` +
        `cases ${r.total}  runs ${samples(r.samples)}  ` +
        `median ${r.pass}  min ${r.min}  max ${r.max}  spread ${r.spread}`,
    );
  }
  out.push("");
  const worst = Math.max(
    0,
    ...report.results.filter((r) => r.measured).map((r) => r.spread ?? 0),
  );
  if (worst > 0) {
    out.push(
      wrap(
        `The suite moves by up to ${worst} case between identical runs. Any mutation delta of ` +
          `${worst} or less is indistinguishable from that wobble, so treat ${worst + 1} as the ` +
          `smallest drop worth believing.`,
        width - 2,
        "  ",
      ),
    );
  } else {
    out.push(
      wrap(
        "Every run scored identically. That is the best case, but it is evidence from " +
          `${report.runs} runs, not a guarantee — re-measure when the suite or model changes.`,
        width - 2,
        "  ",
      ),
    );
  }
  return out.join("\n");
}
