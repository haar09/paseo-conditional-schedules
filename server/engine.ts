import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { dispatch, parseJobs, type Notify } from "./jobs";

type Entry = ReturnType<typeof parseJobs>[number];
type State = {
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
    if (existsSync(configPath)) {
      jobs = parseJobs(readFileSync(configPath, "utf8"));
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
    try {
      Object.assign(s, await dispatch(j, s.digest, notify, controller.signal));
    } catch (e) {
      s.status = "failed";
      s.detail = e instanceof Error ? e.message : "Action failed";
    }
    if (!controller.signal.aborted) {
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
  function status() {
    return {
      configPath,
      error,
      jobs: jobs.map((j) => {
        const { paused, next, last, status, detail } = states.get(j.id)!;
        const action =
          "schedule" in j.action
            ? "Paseo schedule"
            : "notify" in j.action
              ? "Notification"
              : "Command";
        return {
          id: j.id,
          name: j.name || j.id,
          cron: j.cron,
          timezone: j.timezone,
          action: (j.check ? "Check + " : "") + action,
          paused,
          next: paused ? null : next,
          last,
          status,
          detail,
        };
      }),
    };
  }
  return { tick, control, status, stop: () => controller.abort() };
}
