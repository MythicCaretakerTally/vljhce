// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Policy limits — T4, cold-path-only (ENGINE-DESIGN §5).
 *
 * Limits load from a config file at boot; there is no runtime setter.
 * Changing a limit = edit file + restart + `policy.changed` ledger event.
 * A missing or invalid file THROWS — limits fail closed, never default open.
 */
import { readFileSync } from "node:fs";
import { z } from "zod";

export const limitsSchema = z.object({
  /** Hard cap on any single name, pct of book value. */
  perNameCapPct: z.number().positive(),
  /** Hard cap on any single sector, pct of book value. */
  perSectorCapPct: z.number().positive(),
  /** Hard cap on any single theme tag, pct of book value. */
  perThemeCapPct: z.number().positive(),
  /** Cap on the book's aggregate factor tilt (e.g. total momentum exposure), pct. */
  factorTiltCapPct: z.number().positive(),
  /** Max ADD tranches per position. */
  addTranchesMax: z.number().int().min(0),
  /** Monthly turnover budget, pct of book value — binds risk-INCREASING proposals only. */
  monthlyTurnoverBudgetPct: z.number().positive(),
  /** Notional (KRW) above which a risk-increasing proposal needs a second key ≥24h later. */
  twoKeyThresholdKrw: z.number().positive(),
  /** Months a name is barred from re-entry after a STOP execution. */
  reentryCooldownMonths: z.number().int().positive(),
  /** k in maxEntryWeight = draftWeight × (1 − k·disagreementScore) — the debate's ONLY sizing channel. */
  disagreementWeightK: z.number().min(0).max(1),
  /** ADD blackout window around a scheduled earnings date, in trading days. */
  earningsBlackout: z.object({
    daysBefore: z.number().int().min(0),
    daysAfter: z.number().int().min(0),
  }),
});
export type Limits = z.infer<typeof limitsSchema>;

/** Fail-closed loader: any read/parse/shape error propagates — the caller halts. */
export function loadLimits(path: string): Limits {
  const raw = readFileSync(path, "utf8");
  return Object.freeze(limitsSchema.parse(JSON.parse(raw)));
}
