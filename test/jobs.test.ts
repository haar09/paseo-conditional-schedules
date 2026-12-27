import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseJobs, dispatch } from "../server/jobs";
import { createEngine } from "../server/engine";

const base = {
  id: "release",
  cron: "0 */2 * * *",
  timezone: "Europe/Istanbul",
  action: { notify: "Release {{output}}" },
};
const node = (code: string) => [process.execPath, "-e", code];
const parse = (...jobs: unknown[]) => parseJobs(JSON.stringify({ jobs }));
const send = async () => {
  throw Error("unexpected notification");
};
const signal = new AbortController().signal;

test("reject ambiguous jobs, invalid time and unknown options", () => {
  for (const bad of [
    { timezone: "a/b" },
    { cron: "90 * * * *" },
    { onChange: true },
    { action: { command: [] } },
    { action: { notify: "x", schedule: "a" } },
    { id: "--foo" },
    { check: "sh" },
    { extra: true },
  ])
    assert.throws(() => parse({ ...base, ...bad }));
  assert.throws(() => parse(base, base));
});

test("exit 1 skips, other nonzero codes fail closed", async () => {
  for (const code of [1, 2]) {
    const [job] = parse({ ...base, check: node("process.exit(" + code + ")") });
    const result = dispatch(job, undefined, send, signal);
    if (code === 1) assert.equal((await result).status, "skipped");
    else await assert.rejects(result, /Check exited 2/);
  }
});

function fakeSchedule(t: import("node:test").TestContext, mode = "retry") {
  const cwd = mkdtempSync(join(tmpdir(), "fake-paseo-"));
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
    rmSync(cwd, { recursive: true });
  });
  const cli = join(cwd, "paseo");
  writeFileSync(
    cli,
    `#!${process.execPath}
const fs=require("node:fs");
const mode=${JSON.stringify(mode)};
const args=process.argv.slice(2);
const runs=fs.existsSync("history")?JSON.parse(fs.readFileSync("history")):[{id:"old",status:"succeeded",endedAt:"old"}];
if(args[1]==="run-once"){
  fs.appendFileSync("args",args.join(" ")+"\\n");
  const status=mode==="retry" && runs.length===1?"failed":"succeeded";
  if(mode!=="stale")runs.push({id:"run-"+runs.length,status,endedAt:"stamp-"+runs.length});
  if(mode==="race")runs.push({id:"other",status:"succeeded",endedAt:"another"});
  fs.writeFileSync("history",JSON.stringify(runs));
  if(mode==="broken"){console.log("not JSON");process.exit(0)}
}
const lastRunAt=mode==="mismatch"&&args[1]==="run-once"?"unrelated":runs.at(-1).endedAt;
console.log(JSON.stringify({id:"abc123",status:"paused",lastRunAt,...(args[1]==="inspect"?{runs,prompt:"x".repeat(70000)}:{})}));
`,
  );
  chmodSync(cli, 0o700);
  process.env.PATH = cwd;
  const job = {
    ...base,
    cwd,
    check: node("console.log('untrusted')"),
    onChange: true,
    action: { schedule: "abc123" },
  };
  writeFileSync(join(cwd, "jobs.json"), JSON.stringify({ jobs: [job] }));
  return { cwd, job };
}

test("exit zero on failed run retries the same event, then deduplicates after success", async (t) => {
  const { cwd, job } = fakeSchedule(t);
  const statuses = [];
  for (let i = 0; i < 3; i++) {
    const e = createEngine(cwd, send);
    assert.ok(e.control({ id: job.id, op: "run" }).ok);
    for (let n = 0; n < 500 && e.status().jobs[0].status === "running"; n++)
      await delay(20);
    statuses.push(e.status().jobs[0].status);
    e.stop();
  }
  assert.deepEqual(statuses, ["failed", "succeeded", "skipped"]);
  assert.equal(
    readFileSync(join(cwd, "args"), "utf8"),
    "schedule run-once abc123 --json\n".repeat(2),
  );
});

test("reject stale, ambiguous, malformed and mismatched schedule results", async (t) => {
  for (const mode of ["stale", "race", "broken", "mismatch"]) {
    await t.test(mode, async (child) => {
      const { job } = fakeSchedule(child, mode);
      await assert.rejects(
        dispatch(parse(job)[0], undefined, send, signal),
        /schedule/i,
      );
    });
  }
});

test("bound runtime and output, handle missing executables", async () => {
  for (const [command, re] of [
    [node("setInterval(()=>{},1000)"), /Timed out/],
    [node("console.log('x'.repeat(70000))"), /Output limit/],
    [["/does/not/exist"], /Could not start/],
  ] as const) {
    const [job] = parse({ ...base, timeoutSeconds: 1, action: { command } });
    await assert.rejects(dispatch(job, undefined, send, signal), re);
  }
});

test("missed slots coalesce, pause persists, no overlap or duplicate release after restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "jobs-"));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(
    join(dir, "jobs.json"),
    JSON.stringify({
      jobs: [{ ...base, onChange: true, check: node("console.log('1.2.3')") }],
    }),
  );
  let now = new Date("2026-01-01T10:00Z");
  const messages: string[] = [];
  const start = () =>
    createEngine(
      dir,
      async (_, body) => {
        messages.push(body);
      },
      () => now,
    );
  let e = start();
  const status = () => e.status().jobs[0];
  const finish = async () => {
    for (let i = 0; i < 100 && status().status === "running"; i++)
      await delay(20);
    assert.notEqual(status().status, "running");
  };
  assert.equal(status().next, "2026-01-01T11:00:00.000Z");
  now = new Date("2026-01-01T16:00Z");
  e.tick();
  assert.equal(e.control({ id: base.id, op: "run" }).ok, false);
  await finish();
  assert.equal(status().next, "2026-01-01T17:00:00.000Z");
  e.control({ id: base.id, op: "pause" });
  e.stop();
  e = start();
  now = new Date("2026-01-01T17:00Z");
  e.tick();
  assert.equal(status().paused, true);
  assert.equal(e.control({ id: base.id, op: "run" }).ok, false);
  e.control({ id: base.id, op: "resume" });
  assert.equal(status().next, "2026-01-01T19:00:00.000Z");
  e.control({ id: base.id, op: "run" });
  await finish();
  assert.equal(status().status, "skipped");
  assert.deepEqual(messages, ["Release 1.2.3"]);
  e.stop();
});

test("failed action does not mark the output delivered", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "retry-"));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(
    join(dir, "jobs.json"),
    JSON.stringify({
      jobs: [{ ...base, onChange: true, check: node("console.log('retry')") }],
    }),
  );
  let attempts = 0;
  const e = createEngine(dir, async () => {
    if (++attempts === 1) throw Error("rate limited");
  });
  for (const status of ["failed", "succeeded", "skipped"]) {
    e.control({ id: base.id, op: "run" });
    for (let i = 0; i < 100 && e.status().jobs[0].status === "running"; i++)
      await delay(20);
    assert.equal(e.status().jobs[0].status, status);
  }
  assert.equal(attempts, 2);
  e.stop();
});
