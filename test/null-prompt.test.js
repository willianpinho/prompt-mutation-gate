import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  substituteVar,
  writeNullConfig,
  usesBuilder,
  nullEnv,
} from "../src/null-prompt.js";

const require = createRequire(import.meta.url);
const builder = require("../mutation-prompt.cjs");

test("substituteVar replaces the var in defaultTest and in every test", () => {
  const doc = {
    defaultTest: { vars: { system: "REAL PROMPT", other: "keep" } },
    tests: [{ vars: { system: "REAL PROMPT" } }, { vars: { input: "x" } }],
  };
  assert.equal(substituteVar(doc, "system", "NULL"), 2);
  assert.equal(doc.defaultTest.vars.system, "NULL");
  assert.equal(
    doc.defaultTest.vars.other,
    "keep",
    "unrelated vars are untouched",
  );
  assert.equal(doc.tests[0].vars.system, "NULL");
  assert.deepEqual(doc.tests[1].vars, { input: "x" });
});

test("substituteVar reports zero when the var is absent", () => {
  assert.equal(
    substituteVar({ tests: [{ vars: { a: 1 } }] }, "system", "NULL"),
    0,
  );
});

test("writeNullConfig REFUSES a config where the var does not appear", async () => {
  // The worst possible bug in this tool is a null run that silently did not remove
  // the prompt: both runs score the same, and it reports the prompt as inert.
  const dir = mkdtempSync(join(tmpdir(), "pmg-test-"));
  const cfg = join(dir, "c.yaml");
  writeFileSync(cfg, "tests:\n  - vars:\n      input: hello\n");
  await assert.rejects(
    () => writeNullConfig({ configPath: cfg, varName: "system" }),
    /would be identical/,
  );
});

test("writeNullConfig produces a config carrying the null prompt", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pmg-test-"));
  const cfg = join(dir, "c.yaml");
  writeFileSync(
    cfg,
    "defaultTest:\n  vars:\n    system: THE REAL PROMPT\ntests:\n  - vars:\n      input: hi\n",
  );
  const { file, replaced } = await writeNullConfig({
    configPath: cfg,
    varName: "system",
    nullText: "NULLED",
  });
  assert.equal(replaced, 1);
  const written = readFileSync(file, "utf8");
  assert.match(written, /NULLED/);
  assert.doesNotMatch(written, /THE REAL PROMPT/);
});

test("usesBuilder detects whether the null switch is actually wired up", () => {
  assert.equal(
    usesBuilder("prompts:\n  - file://../mutation-prompt.cjs\n"),
    true,
  );
  assert.equal(usesBuilder("prompts:\n  - file://my-own-prompt.txt\n"), false);
});

test("the builder swaps the system prompt when the null env var is set", () => {
  const dir = mkdtempSync(join(tmpdir(), "pmg-test-"));
  const promptFile = join(dir, "p.md");
  writeFileSync(promptFile, "---\nname: x\n---\nTHE REAL INSTRUCTIONS\n");

  const vars = { system_prompt_file: promptFile, input: "the task" };
  const live = builder({ vars });
  assert.equal(live[0].role, "system");
  assert.match(live[0].content, /THE REAL INSTRUCTIONS/);
  assert.doesNotMatch(live[0].content, /name: x/, "frontmatter is stripped");
  assert.equal(live[1].content, "the task");

  const env = nullEnv({ nullText: "You are a helpful assistant." });
  Object.assign(process.env, env);
  try {
    const nulled = builder({ vars });
    assert.equal(nulled[0].content, "You are a helpful assistant.");
    assert.equal(
      nulled[1].content,
      "the task",
      "the USER message must be identical in both phases",
    );
  } finally {
    delete process.env.PROMPT_MUTATION_NULL;
    delete process.env.PROMPT_MUTATION_NULL_TEXT;
  }
});

test("the builder wraps the prompt so promptfoo templating cannot rewrite it", () => {
  const dir = mkdtempSync(join(tmpdir(), "pmg-test-"));
  const promptFile = join(dir, "p.md");
  writeFileSync(promptFile, "Emit {{ placeholder }} literally.\n");
  const [system] = builder({
    vars: { system_prompt_file: promptFile, input: "x" },
  });
  assert.match(system.content, /\{% raw %\}/);
  assert.match(system.content, /\{% endraw %\}/);
});

test("stripFrontmatter leaves a file without frontmatter alone", () => {
  assert.equal(
    builder.stripFrontmatter("No frontmatter here.\n"),
    "No frontmatter here.\n",
  );
  assert.equal(builder.stripFrontmatter("---\na: 1\n---\nBody\n"), "Body\n");
});

test("the builder fails loudly when no prompt file is configured", () => {
  assert.throws(
    () => builder({ vars: { input: "x" } }),
    /no system prompt file/,
  );
});
