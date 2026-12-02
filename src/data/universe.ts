// free signals: https://194-242-56-10.sslip.io/m/gh
/** Universe config (S0) — versioned, fail-closed. Every decision records universe.version. */
import { readFileSync } from "node:fs";
import { z } from "zod";

export const universeSchema = z.object({
  version: z.string().min(1),
  kr: z.array(
    z.object({
      symbol: z.string().length(6),
      name: z.string().min(1),
      sector: z.string().min(1),
      dartCorpCode: z.string().length(8),
      yahoo: z.string().min(1),
    }),
  ),
  us: z.array(
    z.object({
      symbol: z.string().min(1),
      sector: z.string().min(1),
      cik: z.string().min(1),
      yahoo: z.string().min(1),
    }),
  ),
});
export type Universe = z.infer<typeof universeSchema>;

export function loadUniverse(path: string): Universe {
  return Object.freeze(universeSchema.parse(JSON.parse(readFileSync(path, "utf8"))));
}
