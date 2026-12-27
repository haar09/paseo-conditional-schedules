import { execFile } from "node:child_process";
import { promisify } from "node:util";

const cli = promisify(execFile);
async function schedule(id: string, prompt?: string) {
  const args =
    prompt === undefined
      ? ["inspect", id]
      : ["update", id, "--prompt=" + prompt];
  try {
    const { stdout } = await cli("paseo", ["schedule", ...args, "--json"], {
      timeout: 30000,
      maxBuffer: 16 * 1024 * 1024,
    });
    const data = JSON.parse(stdout);
    if (data.id !== id || typeof data.prompt !== "string") throw Error();
    return data as { prompt: string; status: string };
  } catch {
    throw Error("Check the linked schedule ID and Paseo CLI availability.");
  }
}
export function nativeEditor(
  resolve: (id: string) => { target?: string; running: boolean },
) {
  const busy = new Set<string>();
  async function read({ id }: { id: string }) {
    const { target } = resolve(id);
    if (!target) throw Error("No linked schedule");
    const { prompt } = await schedule(target);
    return { prompt };
  }
  async function save({
    id,
    previous,
    prompt,
  }: {
    id: string;
    previous: string;
    prompt: string;
  }) {
    const { target, running } = resolve(id);
    if (!target || running || busy.has(target))
      return { ok: false, message: "Schedule is unavailable or running." };
    busy.add(target);
    try {
      const current = await schedule(target);
      const latest = resolve(id);
      if (
        current.prompt !== previous ||
        latest.target !== target ||
        latest.running
      )
        return { ok: false, message: "Schedule changed. Reopen the job." };
      const updated = await schedule(target, prompt);
      if (updated.prompt !== prompt || updated.status !== current.status)
        return { ok: false, message: "Verify the prompt and status in Paseo." };
      return { ok: true, message: "Prompt saved" };
    } catch {
      return {
        ok: false,
        message: "Check the linked schedule in Paseo before retrying.",
      };
    } finally {
      busy.delete(target);
    }
  }
  return { read, save };
}
