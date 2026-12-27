import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const statusRpc = defineRpc({
  name: "jobs.status",
  input: z.object({}),
  output: z.object({
    configPath: z.string(),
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
