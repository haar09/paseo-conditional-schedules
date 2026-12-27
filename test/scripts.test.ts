import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createEngine } from "../server/engine";
import {
  changeRpc,
  editRpc,
  logsRpc,
  nativeRpc,
  saveNativeRpc,
  type Draft,
} from "../shared/rpc";
import { parseJobs } from "../server/jobs";
const id = "report";
const base: Draft = {
  id,
  cron: "0 * * * *",
  captureOutput: true,
  action: { notify: "{{output}}" },
};
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "script-"));
  const messages: string[] = [];
  const start = () =>
    createEngine(dir, async (_, body) => {
      messages.push(body);
    });
  let engine = start();
  t.after(() => {
    engine.stop();
    rmSync(dir, { recursive: true });
  });
  return {
    messages,
    dir,
    restart() {
      engine.stop();
      engine = start();
    },
    save(job: Draft, env?: Record<string, string | null>) {
      const status = engine.status();
      return engine.change(
        changeRpc.input.parse({
          id,
          revision: status.revision,
          job,
          env,
          op: status.jobs.length ? "update" : "create",
        }),
      );
    },
    read() {
      return editRpc.output.parse(
        engine.edit({ id, revision: engine.status().revision }),
      );
    },
    async run() {
      assert.ok(engine.control({ id, op: "run" }).ok);
      for (
        let i = 0;
        i < 500 && engine.status().jobs[0].status === "running";
        i++
      )
        await delay(20);
      return logsRpc.output.parse(engine.logs({ id })).runs[0];
    },
  };
}
test("script checks pass literal output to actions with private state across restarts", async (t) => {
  const e = setup(t);
  const job: Draft = {
    ...base,
    script: { language: "python", code: 'print("a b $HOME")' },
    action: {
      script: {
        language: "bash",
        code: 'echo "$CONDITIONAL_OUTPUT" >> "$CONDITIONAL_STATE_DIR/results"',
      },
    },
  };
  assert.ok(e.save(job).ok);
  assert.equal((await e.run()).status, "succeeded");
  e.restart();
  assert.equal((await e.run()).status, "succeeded");
  assert.equal(
    readFileSync(join(e.dir, "data", id, "results"), "utf8"),
    "a b $HOME\na b $HOME\n",
  );
});
test("job variables stay encrypted on disk, hidden on edit and masked in logs and notifications", async (t) => {
  const e = setup(t);
  const job: Draft = {
    ...base,
    script: {
      language: "javascript",
      code: 'console.log(process.env.TEST_VALUE ?? "removed");console.error(process.env.TEST_VALUE)',
    },
  };
  const token = "test-private-long-value";
  assert.ok(e.save(job, { TEST_VALUE: token }).ok);
  assert.equal(statSync(join(e.dir, "environment.key")).mode & 0o777, 0o600);
  e.restart();
  assert.deepEqual(e.read(), { ...job, envKeys: ["TEST_VALUE"] });
  assert.ok(e.save({ ...job, name: "new" }).ok);
  const result = await e.run();
  assert.equal(result.status, "succeeded");
  assert.equal(result.output, "[redacted]\n[redacted]");
  assert.deepEqual(e.messages, ["[redacted]"]);
  for (const name of ["jobs.json", "state.json"])
    assert.ok(!readFileSync(join(e.dir, name), "utf8").includes(token));
  assert.ok(e.save(job, { TEST_VALUE: null }).ok);
  assert.equal((await e.run()).status, "succeeded");
  assert.equal(e.messages.at(-1), "removed");
});
test("capture defaults off, failures and skips remain distinguishable", async (t) => {
  const e = setup(t);
  assert.ok(
    e.save({
      ...base,
      captureOutput: false,
      script: { language: "bash", code: "echo skip; exit 1" },
    }).ok,
  );
  const first = await e.run();
  assert.equal(first.status, "skipped");
  assert.equal(first.output, "");
  assert.ok(
    e.save({
      ...base,
      action: { script: { language: "python", code: "raise SystemExit(1)" } },
    }).ok,
  );
  assert.equal((await e.run()).status, "failed");
  assert.deepEqual(e.messages, []);
});
test("reject ambiguous checks, invalid script types and provider flags", () => {
  for (const patch of [
    { check: ["test"], script: { language: "bash", code: "true" } },
    { action: { script: { language: "ruby", code: "true" } } },
    { action: { provider: "--flag", prompt: "run" } },
  ])
    assert.throws(() =>
      parseJobs(JSON.stringify({ jobs: [{ ...base, ...patch }] })),
    );
  assert.ok(nativeRpc.name && saveNativeRpc.name);
});
