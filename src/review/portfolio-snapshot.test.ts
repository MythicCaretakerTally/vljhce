// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import type { FundamentalPoint } from "../data/fundamental-store";
import { FundamentalStore } from "../data/fundamental-store";
import { PriceStore } from "../data/price-store";
import type { BookState } from "../exec/paper-book";
import { HORIZON_MONTHS } from "../schemas/plan";
import type { HorizonPlan } from "../schemas/plan";
import { buildPortfolioSnapshot } from "./portfolio-snapshot";

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_700_000_000_000;
const AS_OF = T0 + 10 * DAY;
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(16);
const STOCK = { market: "kr" as const, symbol: "005930" };
const BENCHMARK = { market: "kr" as const, symbol: "KOSPI200" };

const book: BookState = {
  market: "kr",
  cash: 100,
  positions: [{ symbol: STOCK.symbol, qty: 9, basisPrice: 100 }],
  bookIndex: 1,
  benchIndex: 1,
  lastEquity: 1_000,
  lastBench: 100,
  cumulativeFriction: 5,
  stoppedAt: null,
  stopReason: null,
};

function point(availabilityTs: number, eps: number): FundamentalPoint {
  return {
    fiscalDate: T0 - 365 * DAY,
    availabilityTs,
    eps,
    bookValuePerShare: 50,
    netIncome: 100,
    totalEquity: 1_000,
    totalAssets: 2_000,
    operatingCashFlow: 120,
    operatingIncome: 130,
    interestExpense: 10,
    sharesOutstanding: 100,
    revenue: 1_000,
  };
}

function plan(): HorizonPlan {
  return {
    symbol: STOCK.symbol,
    market: "kr",
    planHash: HASH_B,
    thesisId: "thesis-1",
    universeVersion: "universe-1",
    entry: { ts: T0, price: 100, weightPct: 90 },
    horizons: HORIZON_MONTHS.map((months) => ({
      months,
      stopLossPct: -20,
      addBelowPct: -10,
      waitBand: [-5, 15],
      takeProfitPct: 25,
      takeFraction: 0.5,
      thesisCheckpoint: `checkpoint-${months}`,
      ...(months === 36 ? { terminalReview: true } : {}),
    })),
    addTranchesMax: 2,
    maxWeightPct: 90,
    themeTags: ["semiconductor"],
    createdBy: "human",
    approvedTs: T0,
  };
}

function stores(): { prices: PriceStore; fundamentals: FundamentalStore } {
  const prices = new PriceStore();
  prices.importSeries(STOCK, [
    { ts: T0, close: 100, dollarVolume: 1_000_000 },
    { ts: AS_OF, close: 110, dollarVolume: 1_000_000 },
  ]);
  prices.importSeries(BENCHMARK, [
    { ts: T0, close: 100, dollarVolume: 1_000_000 },
    { ts: AS_OF, close: 105, dollarVolume: 1_000_000 },
  ]);
  const fundamentals = new FundamentalStore();
  fundamentals.import(STOCK, [
    point(T0 - DAY, 10),
    point(AS_OF + DAY, 99),
  ]);
  return { prices, fundamentals };
}

describe("portfolio snapshot", () => {
  test("values holdings and benchmark on one PIT window", () => {
    const { prices, fundamentals } = stores();
    const snapshot = buildPortfolioSnapshot({
      asOfTs: AS_OF,
      maxPriceAgeMs: DAY,
      sourceDigest: HASH_A,
      paperBookId: "paper-main",
      book,
      prices,
      fundamentals,
      benchmark: { id: "kospi-200", key: BENCHMARK, windowStartTs: T0 },
      equityHistory: [
        { ts: T0, equity: 1_000 },
        { ts: T0 + 5 * DAY, equity: 1_100 },
      ],
      classifications: {
        [STOCK.symbol]: { sector: "technology", themes: ["semiconductor"] },
      },
      plans: [plan()],
    });

    expect(snapshot.decision).toBe("recommend");
    expect(snapshot.equity).toBe(1_090);
    expect(snapshot.portfolioReturnPct).toBeCloseTo(9);
    expect(snapshot.benchmarkReturnPct).toBeCloseTo(5);
    expect(snapshot.excessReturnPct).toBeCloseTo(4);
    expect(snapshot.drawdownPct).toBeCloseTo(-0.909, 2);
    expect(snapshot.cumulativeFriction).toBe(5);
    expect(snapshot.benchmarkWindowStartTs).toBe(T0);
    expect(snapshot.holdings[0]).toMatchObject({
      symbol: STOCK.symbol,
      price: 110,
      marketValue: 990,
      currentWeightPct: 990 / 10.9,
      fundamentalEps: 10,
      planHash: HASH_B,
      checkpointStatus: "pending-review",
      decision: "recommend",
    });
    expect(snapshot.sectorExposurePct.technology).toBeCloseTo(990 / 10.9);
    expect(snapshot.themeExposurePct.semiconductor).toBeCloseTo(990 / 10.9);
  });

  test("retains missing and stale holdings as explicit no-decision rows", () => {
    const { fundamentals } = stores();
    const prices = new PriceStore();
    prices.importSeries(STOCK, [
      { ts: T0, close: 100, dollarVolume: 1_000_000 },
    ]);
    prices.importSeries(BENCHMARK, [
      { ts: T0, close: 100, dollarVolume: 1_000_000 },
      { ts: AS_OF, close: 105, dollarVolume: 1_000_000 },
    ]);

    const stale = buildPortfolioSnapshot({
      asOfTs: AS_OF,
      maxPriceAgeMs: DAY,
      sourceDigest: HASH_A,
      paperBookId: "paper-main",
      book,
      prices,
      fundamentals,
      benchmark: { id: "kospi-200", key: BENCHMARK, windowStartTs: T0 },
      equityHistory: [{ ts: T0, equity: 1_000 }],
      classifications: {},
      plans: [],
    });
    expect(stale.decision).toBe("no-decision");
    expect(stale.holdings).toHaveLength(1);
    expect(stale.holdings[0]).toMatchObject({
      symbol: STOCK.symbol,
      freshness: "stale",
      decision: "no-decision",
      planHash: null,
      checkpointStatus: "missing-plan",
    });
    expect(stale.holdings[0]?.noDecisionReasons).toEqual(
      expect.arrayContaining(["stale-price", "missing-plan"]),
    );

    const missing = buildPortfolioSnapshot({
      asOfTs: AS_OF,
      maxPriceAgeMs: DAY,
      sourceDigest: HASH_A,
      paperBookId: "paper-main",
      book: { ...book, positions: [{ symbol: "MISSING", qty: 1, basisPrice: 50 }] },
      prices,
      fundamentals,
      benchmark: { id: "kospi-200", key: BENCHMARK, windowStartTs: T0 },
      equityHistory: [{ ts: T0, equity: 1_000 }],
      classifications: {},
      plans: [],
    });
    expect(missing.holdings[0]).toMatchObject({
      symbol: "MISSING",
      price: null,
      marketValue: null,
      currentWeightPct: null,
      freshness: "missing",
      decision: "no-decision",
    });
  });
});
