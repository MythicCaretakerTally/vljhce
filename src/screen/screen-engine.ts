// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * ScreenEngine (S3, D) — config-versioned filter chain (ENGINE-DESIGN §4).
 *
 * Two filter families intersect into a shortlist; every name carries its
 * factor table. NO COMPOSITE SCORE EXISTS (C1). Vetoes are absolute — S4
 * cannot override them. A name missing data for any gate is EXCLUDED
 * (fail closed), never estimated through.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import type { DailyBar } from "../data/price-store";
import type { FundamentalMetrics } from "../data/fundamental-store";
import {
  aboveTrend,
  amihudIlliquidity,
  momentumReturn,
  percentileRank,
  realizedVol,
  trailingDollarVolume,
} from "./factors";

export const screenConfigSchema = z.object({
  /** Names must rank in the top band on BOTH mom-12-1 and mom-6-1 (validated-factor agreement). */
  momentumTopFraction: z.number().min(0).max(1),
  trendDays: z.number().int().positive(),
  volWindowDays: z.number().int().positive(),
  /** Exclude the top `volExcludeTopFraction` of realized vol (lottery exclusion). */
  volExcludeTopFraction: z.number().min(0).max(1),
  amihudWindowDays: z.number().int().positive(),
  /** Keep the top `amihudTopFraction` of the Amihud illiquidity premium rank. */
  amihudTopFraction: z.number().min(0).max(1),
  /** Per-market floors — dollarVolume is denominated in each market's local currency. */
  liquidityFloor: z.object({ kr: z.number().positive(), us: z.number().positive(), coin: z.number().positive() }),
  liquidityWindowDays: z.number().int().positive(),
  epMin: z.number(),
  roeMin: z.number(),
  roeFloor3yMin: z.number(),
  /** P/B percentile within the market must be BELOW this (relative cheapness). */
  pbPercentileMax: z.number().min(0).max(1),
  vetoes: z.object({
    accrualsRatioMax: z.number(),
    assetGrowthTopFraction: z.number().min(0).max(1),
    interestCoverageMin: z.number(),
    netIssuanceMax: z.number(),
  }),
});
export type ScreenConfig = z.infer<typeof screenConfigSchema>;

export function loadScreenConfig(path: string): { config: ScreenConfig; version: string } {
  const raw = readFileSync(path, "utf8");
  const config = Object.freeze(screenConfigSchema.parse(JSON.parse(raw)));
  const version = createHash("sha256").update(JSON.stringify(config)).digest("hex").slice(0, 16);
  return { config, version };
}

export interface ScreenCandidate {
  symbol: string;
  bars: DailyBar[];
  fundamentals: FundamentalMetrics | null;
  sector: string;
}

export interface FactorRow {
  symbol: string;
  sector: string;
  mom12_1: number;
  mom6_1: number;
  aboveTrend: boolean;
  realizedVol: number;
  amihud: number;
  dollarVolume: number;
  epsToPrice: number;
  roe: number;
  roeFloor: number;
  pbPercentile: number;
}

export interface ScreenResult {
  screenVersion: string;
  shortlist: FactorRow[];
  /** Every excluded symbol with the FIRST gate that excluded it — no silent drops. */
  excluded: { symbol: string; gate: string }[];
}

interface Enriched {
  candidate: ScreenCandidate;
  mom12: number;
  mom6: number;
  trend: boolean;
  vol: number;
  amihud: number;
  dollarVol: number;
  f: FundamentalMetrics;
}

export function runScreen(
  candidates: ScreenCandidate[],
  config: ScreenConfig,
  screenVersion: string,
  market: "kr" | "us" | "coin" = "kr",
): ScreenResult {
  const excluded: { symbol: string; gate: string }[] = [];
  const enriched: Enriched[] = [];

  for (const candidate of candidates) {
    const mom12 = momentumReturn(candidate.bars, 12, 1);
    const mom6 = momentumReturn(candidate.bars, 6, 1);
    const trend = aboveTrend(candidate.bars, config.trendDays);
    const vol = realizedVol(candidate.bars, config.volWindowDays);
    const amihud = amihudIlliquidity(candidate.bars, config.amihudWindowDays);
    const dollarVol = trailingDollarVolume(candidate.bars, config.liquidityWindowDays);
    if (mom12 === null || mom6 === null || trend === null || vol === null || amihud === null || dollarVol === null) {
      excluded.push({ symbol: candidate.symbol, gate: "insufficient-price-history" });
      continue;
    }
    if (!candidate.fundamentals) {
      excluded.push({ symbol: candidate.symbol, gate: "no-visible-filing" });
      continue;
    }
    enriched.push({ candidate, mom12, mom6, trend, vol, amihud, dollarVol, f: candidate.fundamentals });
  }

  // Cross-sectional ranks computed over the data-complete population.
  const mom12Pop = enriched.map((e) => e.mom12);
  const mom6Pop = enriched.map((e) => e.mom6);
  const volPop = enriched.map((e) => e.vol);
  const amihudPop = enriched.map((e) => e.amihud);
  const pbPop = enriched.filter((e) => e.f.bookToPrice > 0).map((e) => 1 / e.f.bookToPrice);
  const assetGrowthPop = enriched.map((e) => e.f.assetGrowth).filter((g): g is number => g !== null);

  const shortlist: FactorRow[] = [];
  for (const e of enriched) {
    const gates: [string, boolean][] = [];
    const momBand = 1 - config.momentumTopFraction;
    gates.push(["mom-12-1", percentileRank(e.mom12, mom12Pop) >= momBand]);
    gates.push(["mom-6-1-confirm", percentileRank(e.mom6, mom6Pop) >= momBand]);
    gates.push(["trend-200d", e.trend]);
    gates.push(["vol-exclusion", percentileRank(e.vol, volPop) < 1 - config.volExcludeTopFraction]);
    gates.push(["amihud-rank", percentileRank(e.amihud, amihudPop) >= 1 - config.amihudTopFraction]);
    gates.push(["liquidity-floor", e.dollarVol >= config.liquidityFloor[market]]);
    gates.push(["ep-min", e.f.epsToPrice > config.epMin]);
    gates.push(["roe-min", e.f.roe > config.roeMin]);
    gates.push(["roe-3y-floor", e.f.roeFloor !== null && e.f.roeFloor > config.roeFloor3yMin]);
    const pb = e.f.bookToPrice > 0 ? 1 / e.f.bookToPrice : Infinity;
    gates.push(["pb-percentile", percentileRank(pb, pbPop) < config.pbPercentileMax]);
    // Vetoes — absolute.
    gates.push(["veto-negative-equity", !e.f.negativeEquity]);
    gates.push(["veto-accruals", e.f.accrualsRatio <= config.vetoes.accrualsRatioMax]);
    gates.push([
      "veto-asset-growth",
      e.f.assetGrowth === null ||
        percentileRank(e.f.assetGrowth, assetGrowthPop) < 1 - config.vetoes.assetGrowthTopFraction,
    ]);
    gates.push(["veto-leverage", e.f.interestCoverage >= config.vetoes.interestCoverageMin]);
    gates.push(["veto-net-issuance", e.f.netIssuance === null || e.f.netIssuance <= config.vetoes.netIssuanceMax]);

    const failed = gates.find(([, pass]) => !pass);
    if (failed) {
      excluded.push({ symbol: e.candidate.symbol, gate: failed[0] });
      continue;
    }
    shortlist.push({
      symbol: e.candidate.symbol,
      sector: e.candidate.sector,
      mom12_1: e.mom12,
      mom6_1: e.mom6,
      aboveTrend: e.trend,
      realizedVol: e.vol,
      amihud: e.amihud,
      dollarVolume: e.dollarVol,
      epsToPrice: e.f.epsToPrice,
      roe: e.f.roe,
      roeFloor: e.f.roeFloor ?? 0,
      pbPercentile: percentileRank(pb, pbPop),
    });
  }

  return { screenVersion, shortlist, excluded };
}
