import { resolve } from "node:path";

export function isProvider(value: string) {
  return /^[\w][\w.-]*(?:\/[\w][\w.:-]*)*$/.test(value);
}

export function promptArgs(
  action: { prompt: string; provider: string },
  output: string,
  cwd: string,
  timeoutSeconds: number,
): string[] {
  if (!isProvider(action.provider)) throw Error("Invalid prompt provider");
  // Bound expansion before allocating repeated copies of the check output.
  const parts = action.prompt.split("{{output}}");
  const bytes =
    Buffer.byteLength(parts.join("")) +
    (parts.length - 1) * Buffer.byteLength(output);
  if (bytes > 65536) throw Error("Prompt exceeds 64 KiB");
  const prompt = parts.join(output);
  if (!prompt.trim() || prompt.includes("\0")) throw Error("Invalid prompt");
  return [
    "paseo",
    "agent",
    "run",
    "--provider",
    action.provider,
    "--cwd",
    resolve(cwd),
    "--wait-timeout",
    timeoutSeconds + "s",
    "--json",
    "--",
    prompt,
  ];
}

// The CLI can exit zero even when the agent timed out or needs permission.
export function assertPromptCompleted(text: string): void {
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw Error("Invalid Paseo agent response");
  }
  switch (result?.status) {
    case "completed":
      return;
    case "timeout":
      throw Error("Agent timed out and may still be running");
    case "permission":
      throw Error("Agent needs permission");
    case "error":
      throw Error("Agent failed");
    default:
      throw Error("Unexpected Paseo agent status");
  }
}
