import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { z } from "zod";
import { Cron } from "croner";

const argv = z
  .array(z.string().refine((s) => !s.includes("\0")))
  .min(1)
  .refine((args) => Boolean(args[0]?.trim()));
const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/);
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
    onChange: z.boolean().default(false),
    timeoutSeconds: z.number().int().min(1).max(86400).default(300),
    action: z.union([
      z.strictObject({ command: argv }),
      z.strictObject({ schedule: id }),
      z.strictObject({ notify: z.string().trim().min(1).max(200) }),
    ]),
  })
  .refine((j) => !j.onChange || j.check, "onChange requires check");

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

function execute(args: string[], job: Job, signal: AbortSignal) {
  return new Promise<{ code: number; text: string }>((resolve, reject) => {
    if (signal.aborted) throw Error("Stopped");
    const group = process.platform !== "win32";
    const child = spawn(args[0], args.slice(1), {
      cwd: job.cwd,
      shell: false,
      detached: group,
      stdio: ["ignore", "pipe", "ignore"],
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
    }
    const abort = () => stop("Stopped");
    signal.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(
      () => stop("Timed out"),
      job.timeoutSeconds * 1000,
    );
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      text += chunk;
      if (text.length > 65536) stop("Output limit exceeded");
    });
    child.on("error", () => {
      failure ||= "Could not start command";
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      if (failure || code === null)
        reject(Error(failure || "Command terminated"));
      else resolve({ code, text: text.trim() });
    });
  });
}

export type Notify = (title: string, body: string) => Promise<void>;
export async function dispatch(
  j: Job,
  previous: string | undefined,
  notify: Notify,
  signal: AbortSignal,
) {
  let text = "";
  let digest = previous;
  if (j.check) {
    const result = await execute(j.check, j, signal);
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
  if ("notify" in action) {
    await notify(
      j.name || j.id,
      action.notify.replaceAll("{{output}}", () => text).slice(0, 500),
    );
  } else {
    const args =
      "command" in action
        ? action.command
        : ["paseo", "schedule", "run-once", action.schedule, "--json"];
    const { code } = await execute(args, j, signal);
    if (code !== 0) throw Error("Action exited " + code);
  }
  return { status: "succeeded", detail: "Action completed", digest };
}
