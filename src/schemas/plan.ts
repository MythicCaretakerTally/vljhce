/**
 * HorizonPlan — the central object (ENGINE-DESIGN §3.1).
 *
 * All band values are signed return percentages vs the (blended) entry basis:
 * stopLossPct < addBelowPct ≤ waitBand[0] ≤ waitBand[1] ≤ takeProfitPct.
 * Any interval not claimed by another band is WAIT by construction.
 *
 * These zod schemas validate SHAPE only. Policy legality (stop monotonicity,
 * weight math, band ordering, dead-money rule…) lives in PolicyGate — an object
 * can be well-formed and still be refused.
 */
import { z } from "zod";

export const HORIZON_MONTHS = [3, 6, 12, 24, 36] as const;
export type HorizonMonths = (typeof HORIZON_MONTHS)[number];

export const horizonRowSchema = z.object({
  months: z.union([z.literal(3), z.literal(6), z.literal(12), z.literal(24), z.literal(36)]),
  /** STOP — signed pct vs entry (e.g. -20). Adds re-anchor a blended basis, never widen the stop. */
  stopLossPct: z.number().negative(),
  /** ADD — drawdown level (signed pct) that triggers an ADD proposal; null = no adds. */
  addBelowPct: z.number().negative().nullable(),
  /** WAIT — return band where the correct action is nothing. */
  waitBand: z.tuple([z.number(), z.number()]),
  /** TAKE — partial/full take level (signed pct); null = hold through. */
  takeProfitPct: z.number().positive().nullable(),
  /** Fraction of position the TAKE proposal sells (1 = full). */
  takeFraction: z.number().min(0).max(1),
  /** What must be TRUE in the business at this horizon (falsifiable, S4). */
  thesisCheckpoint: z.string().min(1),
  /** 36mo dead-money alternative to a take level: explicit terminal review. */
  terminalReview: z.boolean().optional(),
});
export type HorizonRow = z.infer<typeof horizonRowSchema>;

export const horizonPlanSchema = z.object({
  symbol: z.string().min(1),
  market: z.enum(["kr", "us", "coin"]),
  /** sha256 of the canonical plan — stamped into every derived order. */
  planHash: z.string().min(1),
  thesisId: z.string().min(1),
  universeVersion: z.string().min(1),
  entry: z.object({
    ts: z.number().int().positive(),
    price: z.number().positive(),
    /** Weight of BOOK value, not cash. */
    weightPct: z.number().positive(),
  }),
  /** Exactly 5 rows: 3, 6, 12, 24, 36 months. */
  horizons: z.array(horizonRowSchema).length(HORIZON_MONTHS.length),
  addTranchesMax: z.number().int().min(0),
  maxWeightPct: z.number().positive(),
  /** Versioned theme taxonomy tags — PolicyGate enforces the theme-exposure cap. */
  themeTags: z.array(z.string().min(1)).min(1),
  /** ND may draft; only a human-owned save creates. */
  createdBy: z.literal("human"),
  approvedTs: z.number().int().positive().nullable(),
});
export type HorizonPlan = z.infer<typeof horizonPlanSchema>;

/** Rows sorted by months; schema guarantees length, this guarantees coverage of all 5 horizons. */
export function hasAllHorizons(plan: HorizonPlan): boolean {
  const months = [...plan.horizons].map((row) => row.months).sort((a, b) => a - b);
  return HORIZON_MONTHS.every((m, i) => months[i] === m);
}
