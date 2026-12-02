/**
 * ExpectationEngine (S3.5, D) — ENGINE-DESIGN §4.5.
 *
 * Pure function: (E/P, B/P, ROE, wacc) → ImpliedExpectations. No LLM call —
 * both debate chairs argue against this ONE computed number instead of each
 * free-associating their own "what the market believes".
 *
 * formulaVersion "ri-v2" (registered change 2026-08-04; supersedes gordon-v1,
 * whose implied margin collapsed above 100% for low-B/P names — a defect BOTH
 * debate chairs independently flagged in the first live session):
 *
 * - Implied growth from the RESIDUAL-INCOME identity using the company's
 *   ACTUAL current ROE:  P/B = 1 + (ROE − wacc)/(wacc − g)
 *   ⇒ g = wacc − (ROE − wacc)/(P/B − 1)          (for P/B meaningfully > 1)
 *   Read: "at your actual profitability, this price only works if excess
 *   returns compound at g forever." Well-defined at P/B 30 where Gordon broke.
 * - For P/B ≤ ~1 the market prices no durable excess returns; implied growth
 *   falls back to the Gordon E/P form: g = (wacc − E/P)/(1 + E/P).
 * - impliedRoeZeroGrowthPct = wacc · P/B (the old "margin" output) is kept for
 *   continuity but carries an explicit plausibility flag instead of silently
 *   reporting >100% values as if they were margins.
 */
import { z } from "zod";

export const FORMULA_VERSION = "ri-v2";
export const IMPLIED_HORIZON_YEARS = 10;
const PB_RESIDUAL_INCOME_MIN = 1.05;

export const impliedExpectationsSchema = z.object({
  symbol: z.string().min(1),
  ts: z.number().int().positive(),
  screenVersion: z.string().min(1),
  formulaVersion: z.string().min(1),
  wacc: z.number().positive(),
  impliedRevenueGrowthPct: z.number(),
  /** Which identity produced the growth figure — the debate cites this. */
  growthBasis: z.enum(["residual-income", "gordon-ep"]),
  /** wacc·P/B — sustainable ROE the price implies at ZERO growth. */
  impliedRoeZeroGrowthPct: z.number(),
  /** False when the zero-growth ROE exceeds 100% — mathematically inadmissible as a steady state. */
  impliedRoePlausible: z.boolean(),
  impliedHorizonYears: z.number().int().positive(),
  inputs: z.object({ epsToPrice: z.number(), bookToPrice: z.number(), roe: z.number() }),
});
export type ImpliedExpectations = z.infer<typeof impliedExpectationsSchema>;

export function computeImpliedExpectations(input: {
  symbol: string;
  ts: number;
  screenVersion: string;
  wacc: number;
  epsToPrice: number;
  bookToPrice: number;
  roe: number;
}): ImpliedExpectations {
  const { wacc, epsToPrice, bookToPrice, roe } = input;
  if (wacc <= 0) throw new Error("wacc must be positive");
  if (epsToPrice <= 0 || bookToPrice <= 0) {
    throw new Error("ImpliedExpectations needs positive E/P and B/P — unprofitable names never reach S3.5");
  }
  const priceToBook = 1 / bookToPrice;

  let impliedGrowth: number;
  let growthBasis: "residual-income" | "gordon-ep";
  if (priceToBook > PB_RESIDUAL_INCOME_MIN && roe > wacc) {
    growthBasis = "residual-income";
    impliedGrowth = wacc - (roe - wacc) / (priceToBook - 1);
  } else {
    growthBasis = "gordon-ep";
    impliedGrowth = (wacc - epsToPrice) / (1 + epsToPrice);
  }

  const impliedRoeZeroGrowth = wacc * priceToBook;
  return impliedExpectationsSchema.parse({
    symbol: input.symbol,
    ts: input.ts,
    screenVersion: input.screenVersion,
    formulaVersion: FORMULA_VERSION,
    wacc,
    impliedRevenueGrowthPct: impliedGrowth * 100,
    growthBasis,
    impliedRoeZeroGrowthPct: impliedRoeZeroGrowth * 100,
    impliedRoePlausible: impliedRoeZeroGrowth <= 1,
    impliedHorizonYears: IMPLIED_HORIZON_YEARS,
    inputs: { epsToPrice, bookToPrice, roe },
  });
}
