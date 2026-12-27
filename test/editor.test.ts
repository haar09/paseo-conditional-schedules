import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createEngine } from "../server/engine";
import type { Draft } from "../shared/rpc";

const job: Draft = {
  id: "example",
  cron: "0 * * * *",
  name: "Daily report",
  action: { notify: "Hello" },
};
const id = job.id;
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "editor-"));
  const now = () => new Date("2026-01-01T10:00:00Z");
  const start = () => createEngine(dir, async () => {}, now);
  const e = start();
  t.after(() => {
    e.stop();
    rmSync(dir, { recursive: true });
  });
  const target = () => ({ id, revision: e.status().revision });
  const create = () => e.change({ ...target(), op: "create", job });
  const update = (patch: Partial<Draft>) =>
    e.change({ ...target(), op: "update", job: { ...job, ...patch } });
  const file = join(dir, "jobs.json");
  return { e, start, target, create, update, file };
}

test("create, read and edit take effect immediately, preserve pause and survive a restart", (t) => {
  const { e, start, target, create, update, file } = setup(t);
  assert.ok(create().ok);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(e.edit(target()), job);
  assert.equal(e.status().jobs[0].next, "2026-01-01T11:00:00.000Z");
  e.control({ id, op: "pause" });
  const patch = {
    cron: "0 16 * * *",
    timezone: "Europe/Istanbul",
    check: ["/bin/test", "-e", "a b"],
    action: { command: ["echo", "a b", ""] },
  };
  assert.ok(update(patch).ok);
  assert.equal(e.status().jobs[0].paused, true);
  assert.deepEqual(e.edit(target()), { ...job, ...patch });
  e.stop();
  const restarted = start();
  assert.equal(restarted.status().jobs[0].paused, true);
  restarted.control({ id, op: "resume" });
  assert.equal(restarted.status().jobs[0].next, "2026-01-01T13:00:00.000Z");
  assert.ok(
    restarted.change({
      id,
      revision: restarted.status().revision,
      op: "delete",
    }).ok,
  );
  assert.deepEqual(restarted.status().jobs, []);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { jobs: [] });
  assert.deepEqual(
    JSON.parse(readFileSync(join(file, "..", "state.json"), "utf8")),
    {},
  );
  restarted.stop();
});

test("reject duplicates and invalid edits without changing disk or revision", (t) => {
  const { create, update, file, target } = setup(t);
  assert.ok(create().ok);
  const data = readFileSync(file, "utf8");
  const prior = target();
  assert.equal(create().ok, false);
  for (const patch of [
    { id: "different" },
    { cron: "* * * *" },
    { cron: "61 * * * *" },
    { timezone: "unknown" },
    { onChange: true },
    { action: { command: [] } },
    { timeoutSeconds: 0 },
  ]) {
    assert.equal(update(patch).ok, false);
  }
  assert.deepEqual(prior, target());
  assert.equal(readFileSync(file, "utf8"), data);
});

test("stale editors cannot overwrite another session or a manual change", (t) => {
  const { e, target, create, update, file } = setup(t);
  create();
  const stale = target();
  assert.ok(update({ name: "New name" }).ok);
  assert.equal(e.change({ ...stale, op: "delete" }).ok, false);
  assert.throws(() => e.edit(stale), /changed/);
  const external = JSON.stringify({ jobs: [job] });
  writeFileSync(file, external);
  assert.equal(update({ name: "Ignored" }).ok, false);
  assert.equal(readFileSync(file, "utf8"), external);
});

test("running jobs are protected, unrelated changes preserve in-flight state", async (t) => {
  const { e, target, create, update } = setup(t);
  create();
  assert.ok(
    update({ check: [process.execPath, "-e", "setTimeout(()=>{},50)"] }).ok,
  );
  e.control({ id, op: "run" });
  assert.equal(update({ name: "Ignored" }).ok, false);
  assert.equal(e.change({ ...target(), op: "delete" }).ok, false);
  assert.ok(
    e.change({
      ...target(),
      op: "create",
      id: "other",
      job: { ...job, id: "other" },
    }).ok,
  );
  for (let i = 0; i < 100 && e.status().jobs[0].status === "running"; i++)
    await delay(20);
  assert.equal(e.status().jobs[0].status, "succeeded");
});
