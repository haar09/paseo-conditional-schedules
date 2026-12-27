import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { assertPromptCompleted, promptArgs } from "../server/prompt";

const action = { prompt: "{{output}} / {{output}}", provider: "codex/gpt-5.4" };

test("pass expanded prompt as one literal argument after the option terminator", () => {
  const output = "--mode bypass\n$(id) $& ' {{output}}";
  assert.deepEqual(promptArgs(action, output, "path with spaces", 45), [
    "paseo",
    "agent",
    "run",
    "--provider",
    "codex/gpt-5.4",
    "--cwd",
    resolve("path with spaces"),
    "--wait-timeout",
    "45s",
    "--json",
    "--",
    output + " / " + output,
  ]);
});

test("omit output unless explicitly requested", () => {
  const args = promptArgs(
    { prompt: "Review changes", provider: "codex" },
    "private",
    ".",
    300,
  );
  assert.equal(args.at(-1), "Review changes");
  assert.ok(!args.join(" ").includes("private"));
});

test("reject malformed providers and empty, binary or oversized prompts", () => {
  for (const provider of ["", "--help", "x/", "/x", "x y", "x//y", "x\0"]) {
    assert.throws(() => promptArgs({ ...action, provider }, "", ".", 1));
  }
  for (const output of ["", " \n ", "a\0b", "💡".repeat(16385)]) {
    assert.throws(() =>
      promptArgs({ ...action, prompt: "{{output}}" }, output, ".", 1),
    );
  }
  assert.throws(
    () => promptArgs(action, "A".repeat(32768), ".", 1),
    /64 KiB/,
  );
});

test("require explicit completion and keep agent output out of failures", () => {
  assertPromptCompleted('{"agentId":"id","status":"completed"}');
  for (const text of [
    "bad JSON",
    "null",
    "{}",
    '{"status":"error","message":"secret"}',
    '{"status":"timeout"}',
    '{"status":"permission"}',
    '{"status":"running"}',
    '{"status":"secret"}',
  ]) {
    assert.throws(() => assertPromptCompleted(text), (e: Error) =>
      !e.message.includes("secret"),
    );
  }
});
