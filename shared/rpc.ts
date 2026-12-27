import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const statusRpc = defineRpc({
  name: "jobs.status",
  input: z.object({}),
  output: z.object({
    configPath: z.string(),
    revision: z.string(),
    error: z.string().nullable(),
    jobs: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        cron: z.string(),
        timezone: z.string(),
        action: z.string(),
        paused: z.boolean(),
        next: z.string().nullable(),
        last: z.string().nullable(),
        status: z.string(),
        detail: z.string(),
      }),
    ),
  }),
});
export const controlRpc = defineRpc({
  name: "jobs.control",
  input: z.object({ id: z.string(), op: z.enum(["pause", "resume", "run"]) }),
  output: z.object({ ok: z.boolean(), message: z.string() }),
});

const script = z.strictObject({
  language: z.enum(["python", "javascript", "bash"]),
  code: z.string(),
});
export type Script = z.infer<typeof script>;
const draft = z.strictObject({
  id: z.string(),
  name: z.string().optional(),
  cron: z.string(),
  timezone: z.string().optional(),
  cwd: z.string().optional(),
  script: script.optional(),
  linkedSchedule: z.string().optional(),
  envKeys: z.array(z.string()).optional(),
  captureOutput: z.boolean().optional(),
  check: z.array(z.string()).optional(),
  onChange: z.boolean().optional(),
  timeoutSeconds: z.number().optional(),
  action: z.union([
    z.strictObject({ script }),
    z.strictObject({ prompt: z.string(), provider: z.string() }),
    z.strictObject({ command: z.array(z.string()) }),
    z.strictObject({ schedule: z.string() }),
    z.strictObject({ notify: z.string() }),
  ]),
});
export type Draft = z.infer<typeof draft>;

const target = z.strictObject({ id: z.string(), revision: z.string() });
export const editRpc = defineRpc({
  name: "jobs.edit",
  input: target,
  output: draft,
});
const change = target.extend({
  op: z.enum(["create", "update", "delete"]),
  job: draft.optional(),
  env: z.record(z.string(), z.string().nullable()).optional(),
});
export type Change = z.infer<typeof change>;
export const changeRpc = defineRpc({
  name: "jobs.change",
  input: change,
  output: z.object({ ok: z.boolean(), message: z.string() }),
});

const run = z.object({
  started: z.string(),
  ended: z.string(),
  status: z.string(),
  detail: z.string(),
  output: z.string(),
});
export type Run = z.infer<typeof run>;
export const logsRpc = defineRpc({
  name: "jobs.logs",
  input: z.object({ id: z.string() }),
  output: z.object({ runs: z.array(run) }),
});
export const nativeRpc = defineRpc({
  name: "jobs.native",
  input: z.object({ id: z.string() }),
  output: z.object({ prompt: z.string() }),
});
export const saveNativeRpc = defineRpc({
  name: "jobs.save-native",
  input: z.object({
    id: z.string(),
    previous: z.string(),
    prompt: z.string().trim().min(1).max(32000),
  }),
  output: z.object({ ok: z.boolean(), message: z.string() }),
});
