import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Variables = Record<string, string>;

export function unlock(dir: string, id: string, sealed?: string): Variables {
  if (!sealed) return {};
  const key = readFileSync(join(dir, "environment.key"));
  const bytes = Buffer.from(sealed, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([
      cipher.update(bytes.subarray(28)),
      cipher.final(),
    ]).toString(),
  );
}

export function updateEnv(
  dir: string,
  id: string,
  sealed: string | undefined,
  patch: Record<string, string | null>,
) {
  const values = unlock(dir, id, sealed);
  for (const [name, value] of Object.entries(patch)) {
    if (
      !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name) ||
      name.startsWith("CONDITIONAL_") ||
      name in Object.prototype ||
      value?.includes("\0")
    )
      throw Error("Invalid environment variable");
    if (value === null) delete values[name];
    else values[name] = value;
  }
  if (!Object.keys(values).length) return undefined;
  const data = JSON.stringify(values);
  if (Buffer.byteLength(data) > 32768) throw Error("Environment too large");
  const file = join(dir, "environment.key");
  if (!existsSync(file))
    writeFileSync(file, randomBytes(32), { mode: 0o600, flag: "wx" });
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", readFileSync(file), iv);
  cipher.setAAD(Buffer.from(id));
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function redact(text: string, env: Variables) {
  for (const secret of Object.values(env)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length))
    text = text.replaceAll(secret, "\0");
  return text.replaceAll("\0", "[redacted]");
}
