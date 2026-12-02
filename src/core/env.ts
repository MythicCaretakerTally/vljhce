// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Minimal .env loader (no dependency). Loads KEY=VALUE lines from the repo's
 * .env into process.env WITHOUT overriding variables already set — an explicit
 * env always wins over the file. The file is optional (CI has none); the
 * adapters still fail closed when a required key ends up missing.
 *
 * Secrets never enter git: .env is gitignored and this loader never logs values.
 */
import { existsSync, readFileSync } from "node:fs";

export function loadDotEnv(path: string): string[] {
  if (!existsSync(path)) return [];
  const loaded: string[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (process.env[key] !== undefined) continue; // explicit env wins
    const raw = trimmed.slice(eq + 1).trim();
    process.env[key] = raw.replace(/^"(.*)"$/, "$1");
    loaded.push(key); // names only — values are never surfaced
  }
  return loaded;
}
