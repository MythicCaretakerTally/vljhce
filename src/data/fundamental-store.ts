// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * FundamentalStore — per (market, symbol) time-series of FundamentalPoints
 * keyed by AVAILABILITY timestamp (ENGINE-DESIGN §2).
 *
 * PIT discipline (C5): a point is visible from availabilityTs (when the filing
 * became public), never from fiscalDate. All reads take an asOf timestamp.
 */
import { z } from "zod";
import { upperBoundAsOf } from "./as-of";
import type { Market, SeriesKey } from "./price-store";

export const fundamentalPointSchema = z.object({
  /** Fiscal period end (UTC ms). */
  fiscalDate: z.number().int().positive(),
  /** When the filing became publicly available (UTC ms) — the PIT key. */
  availabilityTs: z.number().int().positive(),
  eps: z.number(),
  bookValuePerShare: z.number(),
  netIncome: z.number(),
  totalEquity: z.number(),
  totalAssets: z.number().positive(),
  operatingCashFlow: z.number(),
  operatingIncome: z.number(),
  interestExpense: z.number().min(0),
  sharesOutstanding: z.number().positive(),
  /** Annual revenue; null when the filing lacks a parseable top line (legacy points default null). */
  revenue: z.number().nullable().default(null),
});
export type FundamentalPoint = z.infer<typeof fundamentalPointSchema>;

/** Derived metrics for one symbol as of a timestamp — inputs to the S3 screen. */
export interface FundamentalMetrics {
  epsToPrice: number;
  bookToPrice: number;
  roe: number;
  /** Minimum ROE across the latest `years` annual points (the 3y floor input). */
  roeFloor: number | null;
  /** Sloan accruals: (netIncome − operatingCashFlow) / totalAssets. */
  accrualsRatio: number;
  /** yoy total-asset growth vs the previous annual point. */
  assetGrowth: number | null;
  /** operatingIncome / interestExpense; Infinity when no debt service. */
  interestCoverage: number;
  /** yoy share-count growth (dilution > 0, buyback < 0). */
  netIssuance: number | null;
  negativeEquity: boolean;
  /** netIncome / revenue; null when revenue is unavailable. */
  netMargin: number | null;
  /** yoy revenue growth vs the previous annual point; null when unavailable. */
  revenueGrowth: number | null;
}

function keyOf(key: SeriesKey): string {
  return `${key.market}:${key.symbol}`;
}

export class FundamentalStore {
  private readonly points = new Map<string, FundamentalPoint[]>();

  import(key: SeriesKey, incoming: FundamentalPoint[]): void {
    const validated = incoming.map((p) => {
      const point = fundamentalPointSchema.parse(p);
      if (point.availabilityTs < point.fiscalDate) {
        throw new Error(`PIT violation: availabilityTs ${point.availabilityTs} precedes fiscalDate ${point.fiscalDate}`);
      }
      return point;
    });
    const existing = this.points.get(keyOf(key)) ?? [];
    const merged = new Map<string, FundamentalPoint>();
    for (const p of existing) merged.set(`${p.fiscalDate}:${p.availabilityTs}`, p);
    for (const p of validated) merged.set(`${p.fiscalDate}:${p.availabilityTs}`, p);
    this.points.set(
      keyOf(key),
      [...merged.values()].sort(
        (a, b) => a.availabilityTs - b.availabilityTs || a.fiscalDate - b.fiscalDate,
      ),
    );
  }

  /**
   * Latest version of each fiscal period AVAILABLE as of asOfTs, oldest
   * fiscal period first. A later correction never rewrites earlier PIT reads.
   */
  availableAsOf(key: SeriesKey, asOfTs: number): FundamentalPoint[] {
    const points = this.points.get(keyOf(key)) ?? [];
    const end = upperBoundAsOf(
      points.length,
      asOfTs,
      (index) => points[index]?.availabilityTs ?? Number.POSITIVE_INFINITY,
    );
    const latestByFiscalDate = new Map<number, FundamentalPoint>();
    for (const point of points.slice(0, end)) {
      latestByFiscalDate.set(point.fiscalDate, point);
    }
    return [...latestByFiscalDate.values()].sort((a, b) => a.fiscalDate - b.fiscalDate);
  }

  latestAsOf(key: SeriesKey, asOfTs: number): FundamentalPoint | null {
    const available = this.availableAsOf(key, asOfTs);
    return available.length > 0 ? available[available.length - 1]! : null;
  }

  /**
   * Derived screen metrics as of a timestamp at a given price.
   * Returns null when no filing is visible yet — the screen then EXCLUDES the
   * name (fail closed), it never fills gaps with estimates.
   */
  metricsAsOf(key: SeriesKey, asOfTs: number, price: number, roeFloorYears = 3): FundamentalMetrics | null {
    const available = this.availableAsOf(key, asOfTs);
    const latest = available[available.length - 1];
    if (!latest || price <= 0) return null;

    const prev = available.length > 1 ? available[available.length - 2]! : null;
    const roeOf = (p: FundamentalPoint): number => (p.totalEquity !== 0 ? p.netIncome / p.totalEquity : 0);

    const floorWindow = available.slice(-roeFloorYears);
    const roeFloor = floorWindow.length >= roeFloorYears ? Math.min(...floorWindow.map(roeOf)) : null;

    return {
      epsToPrice: latest.eps / price,
      bookToPrice: latest.bookValuePerShare / price,
      roe: roeOf(latest),
      roeFloor,
      accrualsRatio: (latest.netIncome - latest.operatingCashFlow) / latest.totalAssets,
      assetGrowth: prev ? latest.totalAssets / prev.totalAssets - 1 : null,
      interestCoverage: latest.interestExpense > 0 ? latest.operatingIncome / latest.interestExpense : Infinity,
      netIssuance: prev ? latest.sharesOutstanding / prev.sharesOutstanding - 1 : null,
      negativeEquity: latest.totalEquity <= 0,
      netMargin: latest.revenue !== null && latest.revenue !== 0 ? latest.netIncome / latest.revenue : null,
      revenueGrowth:
        prev && latest.revenue !== null && prev.revenue !== null && prev.revenue !== 0
          ? latest.revenue / prev.revenue - 1
          : null,
    };
  }

  toJSON(): string {
    return JSON.stringify(Object.fromEntries(this.points));
  }

  static fromJSON(json: string): FundamentalStore {
    const store = new FundamentalStore();
    for (const [key, points] of Object.entries(JSON.parse(json) as Record<string, FundamentalPoint[]>)) {
      const [market, ...rest] = key.split(":");
      store.import({ market: market as Market, symbol: rest.join(":") }, points);
    }
    return store;
  }
}

export type { Market, SeriesKey };
