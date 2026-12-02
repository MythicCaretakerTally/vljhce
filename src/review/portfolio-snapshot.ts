// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { FundamentalStore } from "../data/fundamental-store";
import type { Market, PriceStore, SeriesKey } from "../data/price-store";
import type { BookState } from "../exec/paper-book";
import type { HorizonPlan } from "../schemas/plan";
import { holdingReviewSchema } from "./review-schemas";
import type { HoldingReview } from "./review-schemas";

export interface EquityPoint {
  ts: number;
  equity: number;
}

export interface Classification {
  sector: string;
  themes: string[];
}

export interface PortfolioSnapshotInput {
  asOfTs: number;
  maxPriceAgeMs: number;
  sourceDigest: string;
  paperBookId: string;
  book: Readonly<BookState>;
  prices: PriceStore;
  fundamentals: FundamentalStore;
  benchmark: { id: string; key: SeriesKey; windowStartTs: number };
  equityHistory: readonly EquityPoint[];
  classifications: Readonly<Record<string, Classification>>;
  plans: readonly HorizonPlan[];
}

export type HoldingSnapshot = HoldingReview & {
  qty: number;
  basisPrice: number;
  unrealizedReturnPct: number | null;
  fundamentalEps: number | null;
  fundamentalAvailabilityTs: number | null;
  planHash: string | null;
  checkpointStatus: "pending-review" | "missing-plan";
  sector: string;
  themes: string[];
};

export interface PortfolioSnapshot {
  asOfTs: number;
  sourceDigest: string;
  paperBookId: string;
  benchmarkId: string;
  benchmarkWindowStartTs: number;
  decision: "recommend" | "no-decision";
  noDecisionReasons: string[];
  cash: number;
  equity: number | null;
  cumulativeFriction: number;
  portfolioReturnPct: number | null;
  benchmarkReturnPct: number | null;
  excessReturnPct: number | null;
  drawdownPct: number | null;
  holdings: HoldingSnapshot[];
  sectorExposurePct: Record<string, number>;
  themeExposurePct: Record<string, number>;
}

interface ValuedPosition {
  symbol: string;
  qty: number;
  basisPrice: number;
  priceTs: number | null;
  price: number | null;
  marketValue: number | null;
  freshness: "fresh" | "stale" | "missing";
}

function percentChange(current: number, start: number): number | null {
  return start > 0 ? (current / start - 1) * 100 : null;
}

function addExposure(target: Record<string, number>, key: string, weightPct: number): void {
  target[key] = (target[key] ?? 0) + weightPct;
}

function valuePositions(input: PortfolioSnapshotInput): ValuedPosition[] {
  return input.book.positions.map((position) => {
    const key = { market: input.book.market, symbol: position.symbol };
    const bar = input.prices.lastBar(key, input.asOfTs);
    const freshness =
      bar === null
        ? "missing"
        : input.asOfTs - bar.ts <= input.maxPriceAgeMs
          ? "fresh"
          : "stale";
    return {
      symbol: position.symbol,
      qty: position.qty,
      basisPrice: position.basisPrice,
      priceTs: bar?.ts ?? null,
      price: bar?.close ?? null,
      marketValue: bar === null ? null : position.qty * bar.close,
      freshness,
    };
  });
}

function benchmarkReturn(input: PortfolioSnapshotInput): number | null {
  const start = input.prices.lastBar(input.benchmark.key, input.benchmark.windowStartTs);
  const end = input.prices.lastBar(input.benchmark.key, input.asOfTs);
  if (
    start === null ||
    end === null ||
    input.asOfTs - end.ts > input.maxPriceAgeMs
  ) {
    return null;
  }
  return percentChange(end.close, start.close);
}

function drawdown(
  history: readonly EquityPoint[],
  asOfTs: number,
  currentEquity: number,
): number | null {
  const visible = history.filter((point) => point.ts <= asOfTs);
  if (visible.length === 0) return null;
  const peak = Math.max(currentEquity, ...visible.map((point) => point.equity));
  return peak > 0 ? (currentEquity / peak - 1) * 100 : null;
}

function planFor(
  plans: readonly HorizonPlan[],
  market: Market,
  symbol: string,
): HorizonPlan | null {
  return plans.find((plan) => plan.market === market && plan.symbol === symbol) ?? null;
}

export function buildPortfolioSnapshot(input: PortfolioSnapshotInput): PortfolioSnapshot {
  if (input.maxPriceAgeMs < 0) {
    throw new Error("maxPriceAgeMs must be non-negative");
  }
  const valued = valuePositions(input);
  const allPriced = valued.every((position) => position.marketValue !== null);
  const equity = allPriced
    ? input.book.cash + valued.reduce((sum, position) => sum + (position.marketValue ?? 0), 0)
    : null;
  const windowStart = input.equityHistory.find(
    (point) => point.ts === input.benchmark.windowStartTs,
  );
  const portfolioReturnPct =
    equity !== null && windowStart ? percentChange(equity, windowStart.equity) : null;
  const benchmarkReturnPct = benchmarkReturn(input);
  const overallReasons: string[] = [];
  if (equity === null) overallReasons.push("missing-holding-price");
  if (!windowStart) overallReasons.push("missing-equity-window-start");
  if (benchmarkReturnPct === null) overallReasons.push("missing-or-stale-benchmark");

  const sectorExposurePct: Record<string, number> = {};
  const themeExposurePct: Record<string, number> = {};
  const holdings = valued.map((position): HoldingSnapshot => {
    const reasons: string[] = [];
    if (position.freshness === "missing") reasons.push("missing-price");
    if (position.freshness === "stale") reasons.push("stale-price");
    const key = { market: input.book.market, symbol: position.symbol };
    const fundamental = input.fundamentals.latestAsOf(key, input.asOfTs);
    if (!fundamental) reasons.push("missing-fundamentals");
    const plan = planFor(input.plans, input.book.market, position.symbol);
    if (!plan) reasons.push("missing-plan");
    const classification = input.classifications[position.symbol] ?? {
      sector: "unclassified",
      themes: ["untagged"],
    };
    const currentWeightPct =
      equity !== null && equity > 0 && position.marketValue !== null
        ? (position.marketValue / equity) * 100
        : null;
    if (currentWeightPct !== null) {
      addExposure(sectorExposurePct, classification.sector, currentWeightPct);
      for (const theme of classification.themes) {
        addExposure(themeExposurePct, theme, currentWeightPct);
      }
    }
    const decision = reasons.length === 0 ? "recommend" : "no-decision";
    const review = holdingReviewSchema.parse({
      symbol: position.symbol,
      market: input.book.market,
      priceTs: position.priceTs,
      price: position.price,
      marketValue: position.marketValue,
      currentWeightPct,
      freshness: position.freshness,
      sourceDigest: input.sourceDigest,
      decision,
      noDecisionReasons: reasons,
    });
    if (decision === "no-decision") {
      overallReasons.push(...reasons.map((reason) => `${position.symbol}:${reason}`));
    }
    return {
      ...review,
      qty: position.qty,
      basisPrice: position.basisPrice,
      unrealizedReturnPct:
        position.price === null ? null : percentChange(position.price, position.basisPrice),
      fundamentalEps: fundamental?.eps ?? null,
      fundamentalAvailabilityTs: fundamental?.availabilityTs ?? null,
      planHash: plan?.planHash ?? null,
      checkpointStatus: plan ? "pending-review" : "missing-plan",
      sector: classification.sector,
      themes: [...classification.themes].sort(),
    };
  });

  return {
    asOfTs: input.asOfTs,
    sourceDigest: input.sourceDigest,
    paperBookId: input.paperBookId,
    benchmarkId: input.benchmark.id,
    benchmarkWindowStartTs: input.benchmark.windowStartTs,
    decision: overallReasons.length === 0 ? "recommend" : "no-decision",
    noDecisionReasons: [...new Set(overallReasons)].sort(),
    cash: input.book.cash,
    equity,
    cumulativeFriction: input.book.cumulativeFriction,
    portfolioReturnPct,
    benchmarkReturnPct,
    excessReturnPct:
      portfolioReturnPct === null || benchmarkReturnPct === null
        ? null
        : portfolioReturnPct - benchmarkReturnPct,
    drawdownPct: equity === null ? null : drawdown(input.equityHistory, input.asOfTs, equity),
    holdings,
    sectorExposurePct,
    themeExposurePct,
  };
}
