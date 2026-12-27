import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { unlock, updateEnv } from "./environment";
import { nativeEditor } from "./native";
import type { Change, Draft, Run } from "../shared/rpc";
import { join } from "node:path";
import { dispatch, parseJobs, type Notify } from "./jobs";

type Entry = ReturnType<typeof parseJobs>[number];
type Stored = Omit<Draft, "envKeys"> & { sealed?: string };
type State = {
  runs?: Run[];
  cadence: string;
  next: string | null;
  paused: boolean;
  last: string | null;
  status: string;
  detail: string;
  digest?: string;
};

export function createEngine(
  dir: string,
  notify: Notify,
  now = () => new Date(),
) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const configPath = join(dir, "jobs.json");
  const file = join(dir, "state.json");
  const controller = new AbortController();
  const states = new Map<string, State>();
  let jobs: Entry[] = [];
  let error: string | null = null;
  let revision: string = randomUUID();
  let source: string | null = null;
  const readConfig = () =>
    existsSync(configPath) ? readFileSync(configPath, "utf8") : null;

  function save() {
    const tmp = file + "." + process.pid + ".tmp";
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(states), null, 2), {
      mode: 0o600,
    });
    renameSync(tmp, file);
  }
  function advance(j: Entry) {
    return j.clock.nextRun(now())?.toISOString() ?? null;
  }
  try {
    source = readConfig();
    if (source !== null) {
      jobs = parseJobs(source);
      const prior = existsSync(file)
        ? JSON.parse(readFileSync(file, "utf8"))
        : {};
      for (const j of jobs) {
        const cadence = j.cron + " " + j.timezone;
        const s: State = Object.hasOwn(prior, j.id)
          ? prior[j.id]
          : {
              paused: false,
              last: null,
              status: "waiting",
              detail: "",
            };
        if (s.cadence !== cadence || !s.next) {
          s.cadence = cadence;
          s.next = advance(j);
        }
        if (s.status === "running") {
          s.status = "failed";
          s.detail = "Interrupted. Check the target before retrying.";
        }
        states.set(j.id, s);
      }
      save();
    }
  } catch {
    jobs = [];
    error =
      "Cannot load jobs or state. Check JSON, unique IDs, cron, timezone and file permissions.";
    console.error(error);
  }
  function persist() {
    try {
      save();
      return true;
    } catch {
      error = "Could not save schedule state. Check permissions and reload.";
      console.error(error);
      return false;
    }
  }
  async function run(j: Entry, s: State) {
    s.last = now().toISOString();
    s.status = "running";
    s.detail = "";
    if (!persist()) return;
    let output = "";
    try {
      const stateDir = join(dir, "data", j.id);
      mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const env = unlock(dir, j.id, j.sealed);
      Object.assign(
        s,
        await dispatch(j, s.digest, notify, controller.signal, {
          env,
          stateDir,
          log: (text) => {
            output = (output + "\n" + text).trim().slice(-4096);
          },
        }),
      );
    } catch (e) {
      s.status = "failed";
      s.detail = e instanceof Error ? e.message : "Action failed";
    }
    if (!controller.signal.aborted) {
      s.runs = [
        {
          started: s.last,
          ended: now().toISOString(),
          status: s.status,
          detail: s.detail,
          output,
        },
        ...(s.runs ?? []),
      ].slice(0, 30);
      persist();
      console.log(j.id, s.status, s.detail);
    }
  }
  function tick() {
    if (error || controller.signal.aborted) return;
    for (const j of jobs) {
      const s = states.get(j.id)!;
      if (s.paused || !s.next || Date.parse(s.next) > now().getTime()) continue;
      // Coalesce missed ticks. Commit the next slot before any external effects.
      s.next = advance(j);
      if (s.status === "running") persist();
      else void run(j, s);
      if (error) return;
    }
  }
  function control({ id, op }: { id: string; op: "pause" | "resume" | "run" }) {
    const j = jobs.find((j) => j.id === id);
    const s = states.get(id);
    if (!j || !s || error || controller.signal.aborted)
      return { ok: false, message: "Job unavailable" };
    if (op === "run") {
      if (s.paused) return { ok: false, message: "Resume before running" };
      if (s.status === "running")
        return { ok: false, message: "Already running" };
      void run(j, s);
    } else {
      s.paused = op === "pause";
      if (!s.paused) s.next = advance(j);
      persist();
    }
    return {
      ok: !error,
      message:
        error || (op === "run" ? "Started" : s.paused ? "Paused" : "Resumed"),
    };
  }
  function getDrafts(token: string): Stored[] {
    if (error || controller.signal.aborted) throw Error("Editor unavailable");
    if (revision !== token)
      throw Error("Jobs changed. Refresh and reopen the editor.");
    if (readConfig() !== source)
      throw Error("File changed on disk. Reload the plugin before editing.");
    return source === null ? [] : JSON.parse(source).jobs;
  }

  function edit({ id, revision }: Pick<Change, "id" | "revision">) {
    const draft = getDrafts(revision).find((job) => job.id === id);
    if (!draft) throw Error("Job no longer exists");
    const { sealed, ...visible } = draft;
    return sealed
      ? { ...visible, envKeys: Object.keys(unlock(dir, id, sealed)) }
      : visible;
  }

  function change({ id, revision: token, op, job, env }: Change) {
    const fail = (message: string) => ({ ok: false, message });
    let drafts: Stored[];
    try {
      drafts = getDrafts(token);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "Cannot read configuration");
    }
    const index = drafts.findIndex((j) => j.id === id);
    if (op === "create" && index >= 0)
      return fail("That job ID is already in use.");
    if (op !== "create" && index < 0) return fail("Job no longer exists.");
    if (states.get(id)?.status === "running")
      return fail("Wait for this job to finish.");
    if (op === "delete") drafts.splice(index, 1);
    else {
      if (!job || job.id !== id) return fail("Job ID cannot change.");
      const { envKeys, ...fields } = job;
      let sealed = drafts[index]?.sealed;
      if (env && Object.keys(env).length) {
        try {
          sealed = updateEnv(dir, id, sealed, env);
        } catch {
          return fail(
            "Check variable names, environment size and the host key.",
          );
        }
      }
      const stored = { ...fields, sealed };
      if (op === "create") drafts.push(stored);
      else drafts[index] = stored;
    }
    const raw = JSON.stringify({ jobs: drafts }, null, 2) + "\n";
    let compiled: Entry[];
    try {
      compiled = parseJobs(raw);
    } catch (e) {
      if (e instanceof RangeError)
        return fail("Enter a valid time zone, such as Europe/Istanbul.");
      if (e instanceof Error && "issues" in e && Array.isArray(e.issues)) {
        const field = e.issues[0]?.path?.[2];
        return fail(
          field
            ? "Check the " + field + " field."
            : "Check the job settings and the 100-job limit.",
        );
      }
      return fail(
        "Enter a valid five-field cron expression with a future run.",
      );
    }

    const next = compiled.find((j) => j.id === id);
    const previous = jobs[index];
    const state = states.get(id);
    let updated: State | undefined;
    if (next) {
      const cadence = next.cron + " " + next.timezone;
      updated = state
        ? { ...state }
        : {
            paused: false,
            status: "waiting",
            detail: "",
            last: null,
            cadence,
            next: advance(next),
          };
      if (updated.cadence !== cadence) {
        updated.cadence = cadence;
        updated.next = advance(next);
      }
      if (
        previous &&
        (
          ["check", "script", "sealed", "cwd", "action", "onChange"] as const
        ).some((k) => !isDeepStrictEqual(previous[k], next[k]))
      ) {
        delete updated.digest;
      }
    }
    const tmp = configPath + "." + randomUUID() + ".tmp";
    try {
      writeFileSync(tmp, raw, { mode: 0o600, flag: "wx" });
      renameSync(tmp, configPath);
    } catch {
      return fail("Could not save jobs.json. Check host file permissions.");
    }
    source = raw;
    revision = randomUUID();
    jobs = compiled;
    if (updated) states.set(id, updated);
    else states.delete(id);
    if (!persist())
      return fail(
        "Configuration saved, but state could not be written. Reload the plugin.",
      );
    return { ok: true, message: op === "delete" ? "Deleted" : "Saved" };
  }

  function status() {
    return {
      configPath,
      revision,
      error,
      jobs: jobs.map((j) => {
        const { paused, next, last, status, detail } = states.get(j.id)!;
        const action =
          "script" in j.action
            ? j.action.script.language + " script"
            : "prompt" in j.action
              ? "Agent prompt"
              : "schedule" in j.action
                ? "Paseo schedule"
                : "notify" in j.action
                  ? "Notification"
                  : "Command";
        return {
          id: j.id,
          name: j.name || j.id,
          cron: j.cron,
          timezone: j.timezone,
          action: (j.check || j.script ? "Check + " : "") + action,
          paused,
          next: paused ? null : next,
          last,
          status,
          detail,
        };
      }),
    };
  }
  const native = nativeEditor((id) => {
    const j = jobs.find((j) => j.id === id);
    return {
      target:
        j && ("schedule" in j.action ? j.action.schedule : j.linkedSchedule),
      running:
        states.get(id)?.status === "running" ||
        controller.signal.aborted ||
        !!error,
    };
  });
  return {
    native,
    logs: ({ id }: { id: string }) => ({ runs: states.get(id)?.runs ?? [] }),
    tick,
    control,
    status,
    edit,
    change,
    stop: () => controller.abort(),
  };
}
