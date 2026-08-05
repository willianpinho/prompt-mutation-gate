// promptfoo prompt builder for the mutation gate.
//
// Point your promptfoo config at this file and it builds a chat messages array:
//
//   system = the literal body of your prompt file (YAML frontmatter stripped)
//   user   = the test input
//
// When PROMPT_MUTATION_NULL is set, the system prompt is swapped for a trivial
// one. That swap is the whole experiment: everything else about the run — model,
// temperature, cases, assertions — is held constant, so a score change is
// attributable to the prompt and nothing else.
//
//   prompts:
//     - file://node_modules/prompt-mutation-gate/mutation-prompt.cjs
//   defaultTest:
//     vars:
//       system_prompt_file: ./my-agent.md
//   tests:
//     - vars:
//         input: "the task input"
//
// CommonJS on purpose: promptfoo loads `file://*.cjs` prompt functions through
// require(), so this file must stay require-able regardless of the host
// package's module type.

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_NULL_PROMPT = "You are a helpful assistant.";

/**
 * Strip YAML frontmatter so the system prompt is the instruction body alone.
 * Frontmatter is metadata for whatever loads the file; the model never sees it,
 * and including it here would measure a prompt nobody actually ships.
 */
function stripFrontmatter(md) {
  if (md.startsWith("---")) {
    const end = md.indexOf("\n---", 3);
    if (end !== -1) {
      return md.slice(md.indexOf("\n", end + 1) + 1).trimStart();
    }
  }
  return md;
}

function resolvePromptFile(vars, baseDir) {
  const file =
    vars.system_prompt_file || process.env.PROMPT_MUTATION_PROMPT_FILE;
  if (!file) {
    throw new Error(
      "mutation-prompt: no system prompt file. Set the `system_prompt_file` var in your " +
        "promptfoo config, or pass --prompt <file> on the CLI.",
    );
  }
  return path.isAbsolute(file) ? file : path.resolve(baseDir, file);
}

module.exports = function mutationPrompt({ vars = {} }) {
  const user = String(vars.input ?? vars.user ?? "");

  if (process.env.PROMPT_MUTATION_NULL) {
    return [
      {
        role: "system",
        content: process.env.PROMPT_MUTATION_NULL_TEXT || DEFAULT_NULL_PROMPT,
      },
      { role: "user", content: user },
    ];
  }

  // Relative paths resolve against the config's directory when the CLI provides
  // it, so a config can reference its prompt the way a human would read it.
  const baseDir = process.env.PROMPT_MUTATION_BASE_DIR || __dirname;
  const body = stripFrontmatter(
    fs.readFileSync(resolvePromptFile(vars, baseDir), "utf8"),
  );

  // Wrapped in a nunjucks raw block by default: promptfoo templates the prompt,
  // and a system prompt containing `{{ ... }}` or `{% ... %}` (common in prompts
  // that document their own templating) would otherwise be silently rewritten —
  // the run would measure a mangled prompt and report the result as if it were
  // yours. Opt out with PROMPT_MUTATION_NO_RAW=1 if you WANT var interpolation.
  const content = process.env.PROMPT_MUTATION_NO_RAW
    ? body
    : `{% raw %}${body}{% endraw %}`;

  return [
    { role: "system", content },
    { role: "user", content: user },
  ];
};

module.exports.stripFrontmatter = stripFrontmatter;
module.exports.DEFAULT_NULL_PROMPT = DEFAULT_NULL_PROMPT;
