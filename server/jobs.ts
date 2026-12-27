import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { z } from "zod";
import { redact, type Variables } from "./environment";
import { assertPromptCompleted, isProvider, promptArgs } from "./prompt";
import type { Script } from "../shared/rpc";
import { Cron } from "croner";

const argv = z
  .array(z.string().refine((s) => !s.includes("\0")))
  .min(1)
  .refine((args) => Boolean(args[0]?.trim()));
const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/);
const script = z.strictObject({
  language: z.enum(["python", "javascript", "bash"]),
  code: z
    .string()
    .max(131072)
    .refine((code) => !!code.trim() && !code.includes("\0")),
});
const job = z
  .strictObject({
    id,
    name: z.string().trim().min(1).max(100).optional(),
    cron: z
      .string()
      .trim()
      .refine((s) => s.split(/\s+/).length === 5),
    timezone: z.string().default("UTC"),
    cwd: z.string().min(1).default(homedir()),
    check: argv.optional(),
    script: script.optional(),
    sealed: z.string().optional(),
    linkedSchedule: id.optional(),
    captureOutput: z.boolean().default(false),
    onChange: z.boolean().default(false),
    timeoutSeconds: z.number().int().min(1).max(86400).default(300),
    action: z.union([
      z.strictObject({ script }),
      z.strictObject({
        prompt: z.string().trim().min(1).max(32000),
        provider: z.string().trim().refine(isProvider),
      }),
      z.strictObject({ command: argv }),
      z.strictObject({ schedule: id }),
      z.strictObject({ notify: z.string().trim().min(1).max(200) }),
    ]),
  })
  .refine((j) => !(j.script && j.check), "Select a single check")
  .refine(
    (j) => !j.linkedSchedule || "script" in j.action,
    "Only scripts can link a schedule",
  )
  .refine((j) => !j.onChange || j.check || j.script, "onChange requires check");

export type Job = z.infer<typeof job>;
export function parseJobs(raw: string) {
  const jobs = z
    .strictObject({ jobs: z.array(job).max(100) })
    .parse(JSON.parse(raw)).jobs;
  const seen = new Set<string>();
  return jobs.map((j) => {
    if (seen.has(j.id)) throw Error("Duplicate job ID");
    seen.add(j.id);
    new Intl.DateTimeFormat("en", { timeZone: j.timezone });
    const clock = new Cron(j.cron, { timezone: j.timezone });
    if (!clock.nextRun()) throw Error("No future run");
    return { ...j, clock };
  });
}

type Runtime = {
  env: Variables;
  stateDir: string;
  log: (text: string) => void;
};
function execute(
  program: string[] | Script,
  job: Job,
  signal: AbortSignal,
  runtime?: Runtime,
  output?: string,
  stdoutLimit = 65536,
) {
  const script = Array.isArray(program) ? undefined : program;
  const args = Array.isArray(program)
    ? program
    : {
        python: ["python3", "-"],
        javascript: ["node", "-"],
        bash: ["bash", "-s"],
      }[program.language];
  const env = {
    ...process.env,
    ...(script?.language === "python" ? { PYTHONSAFEPATH: "1" } : {}),
    ...runtime?.env,
    ...(runtime ? { CONDITIONAL_STATE_DIR: runtime.stateDir } : {}),
    ...(output !== undefined ? { CONDITIONAL_OUTPUT: output } : {}),
  };
  return new Promise<{ code: number; text: string }>((resolve, reject) => {
    if (signal.aborted) throw Error("Stopped");
    const group = process.platform !== "win32";
    const child = spawn(args[0], args.slice(1), {
      cwd: job.cwd,
      shell: false,
      detached: group,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.on("error", () => {}); // Early exit may close stdin before the write completes.
    child.stdin.end(script?.code);
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      if (stderr.length < 65536) stderr += chunk;
    });
    let text = "";
    let failure = "";
    function stop(reason: string) {
      failure ||= reason;
      if (!child.pid) return;
      try {
        if (group) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        /* process already ended */
      }
      child.stdout.destroy();
      child.stderr.destroy();
      child.stdin.destroy();
    }
    const abort = () => stop("Stopped");
    signal.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(
      () => stop("Timed out"),
      job.timeoutSeconds * 1000,
    );
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      text += chunk;
      if (text.length > stdoutLimit) stop("Output limit exceeded");
    });
    child.on("error", () => {
      failure ||= "Could not start command";
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      if (runtime && job.captureOutput) {
        const clean = (value: string) => redact(value, runtime.env);
        runtime.log(
          [
            text.length > 65536 ? "[stdout omitted]" : clean(text).trimEnd(),
            stderr.length >= 65536
              ? "[stderr omitted]"
              : clean(stderr).trimEnd(),
          ]
            .filter(Boolean)
            .join("\n"),
        );
      }
      if (failure || code === null)
        reject(Error(failure || "Command terminated"));
      else resolve({ code, text: text.trim() });
    });
  });
}

const summary = z.object({ id: z.string(), lastRunAt: z.string().nullable() });
const history = summary.extend({
  runs: z.array(
    z.object({
      id: z.string().min(1),
      status: z.string(),
      endedAt: z.string().nullable(),
    }),
  ),
});

// run-once reports the schedule's status, even if its agent failed.
// Match its completion time to exactly one new run in the full history.
async function runSchedule(
  id: string,
  job: Job,
  signal: AbortSignal,
  runtime?: Runtime,
) {
  const inspect = async () => {
    // Inspection includes previous prompts and outputs. Never capture them in the job log.
    const result = await execute(
      ["paseo", "schedule", "inspect", id, "--json"],
      { ...job, captureOutput: false },
      signal,
      runtime,
      undefined,
      16 * 1024 * 1024,
    );
    const data = history.safeParse(parseSchedule(result.text));
    if (result.code !== 0 || !data.success || data.data.id !== id)
      throw Error("Invalid schedule history");
    return data.data.runs;
  };
  const before = await inspect();
  if (before.some((run) => !run.endedAt))
    throw Error("Schedule already running");
  const seen = new Set(before.map((run) => run.id));
  const result = await execute(
    ["paseo", "schedule", "run-once", id, "--json"],
    job,
    signal,
    runtime,
  );
  if (result.code !== 0) throw Error("Schedule command exited " + result.code);
  const response = summary.safeParse(parseSchedule(result.text));
  if (!response.success || response.data.id !== id || !response.data.lastRunAt)
    throw Error("Invalid schedule result");
  const added = (await inspect()).filter((run) => !seen.has(run.id));
  if (added.length !== 1 || added[0].endedAt !== response.data.lastRunAt)
    throw Error("Cannot verify schedule run");
  if (added[0].status !== "succeeded")
    throw Error("Schedule run did not succeed");
}

function parseSchedule(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw Error("Invalid schedule response");
  }
}

export type Notify = (title: string, body: string) => Promise<void>;
export async function dispatch(
  j: Job,
  previous: string | undefined,
  notify: Notify,
  signal: AbortSignal,
  runtime?: Runtime,
) {
  let text = "";
  let digest = previous;
  const check = j.script ?? j.check;
  if (check) {
    const result = await execute(check, j, signal, runtime);
    if (result.code === 1)
      return { status: "skipped", detail: "Condition false" };
    if (result.code !== 0) throw Error("Check exited " + result.code);
    text = result.text;
    if (j.onChange) {
      if (!text) throw Error("Change check returned empty output");
      digest = createHash("sha256").update(text).digest("hex");
      if (digest === previous)
        return { status: "skipped", detail: "No change" };
    }
  }
  if (signal.aborted) throw Error("Stopped");
  const action = j.action;
  const safe = runtime ? redact(text, runtime.env) : text;
  if ("notify" in action) {
    await notify(
      j.name || j.id,
      action.notify.replaceAll("{{output}}", () => safe).slice(0, 500),
    );
  } else if ("schedule" in action) {
    await runSchedule(action.schedule, j, signal, runtime);
  } else {
    const args =
      "script" in action
        ? action.script
        : "prompt" in action
          ? promptArgs(action, safe, j.cwd, j.timeoutSeconds)
          : action.command;
    const { code, text: response } = await execute(
      args,
      j,
      signal,
      runtime,
      "script" in action || "command" in action ? text : undefined,
    );
    if (code !== 0) throw Error("Action exited " + code);
    if ("prompt" in action) assertPromptCompleted(response);
  }
  return { status: "succeeded", detail: "Action completed", digest };
}
