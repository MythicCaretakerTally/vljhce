// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import type { DailyBar } from "../data/price-store";
import type { FundamentalMetrics } from "../data/fundamental-store";
import type { ScreenCandidate, ScreenConfig } from "./screen-engine";
import { runScreen } from "./screen-engine";
import { computeImpliedExpectations } from "./expectation-engine";

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_700_000_000_000;

const CONFIG: ScreenConfig = {
  momentumTopFraction: 0.5,
  trendDays: 200,
  volWindowDays: 63,
  volExcludeTopFraction: 0.1,
  amihudWindowDays: 63,
  amihudTopFraction: 1.0,
  liquidityFloor: { kr: 1_000, us: 1_000, coin: 1_000 },
  liquidityWindowDays: 21,
  epMin: 0.03,
  roeMin: 0.08,
  roeFloor3yMin: 0,
  pbPercentileMax: 0.95,
  vetoes: {
    accrualsRatioMax: 0.1,
    assetGrowthTopFraction: 0.1,
    interestCoverageMin: 3,
    netIssuanceMax: 0.05,
  },
};

/** Gently rising series with mild noise — passes trend, sane vol. */
function risingBars(count: number, drift: number, dollarVolume = 1_000_000): DailyBar[] {
  let close = 100;
  return Array.from({ length: count }, (_, i) => {
    close *= 1 + drift + (i % 2 === 0 ? 0.001 : -0.001);
    return { ts: T0 + i * DAY, close, dollarVolume };
  });
}

function goodFundamentals(overrides: Partial<FundamentalMetrics> = {}): FundamentalMetrics {
  return {
    epsToPrice: 0.08,
    bookToPrice: 0.9,
    roe: 0.15,
    roeFloor: 0.1,
    accrualsRatio: 0.02,
    assetGrowth: 0.05,
    interestCoverage: 12,
    netIssuance: -0.01,
    negativeEquity: false,
    netMargin: null,
    revenueGrowth: null,
    ...overrides,
  };
}

function candidate(symbol: string, overrides: Partial<ScreenCandidate> = {}): ScreenCandidate {
  return { symbol, bars: risingBars(320, 0.002), fundamentals: goodFundamentals(), sector: "tech", ...overrides };
}

describe("runScreen", () => {
  test("a strong candidate passes; a weak-momentum one is excluded by rank", () => {
    const result = runScreen(
      [
        candidate("WIN", { bars: risingBars(320, 0.004) }),
        candidate("MID", { bars: risingBars(320, 0.002) }),
        candidate("LOSE", { bars: risingBars(320, 0.0001) }),
      ],
      CONFIG,
      "v-test",
    );
    const symbols = result.shortlist.map((r) => r.symbol);
    expect(symbols).toContain("WIN");
    expect(symbols).not.toContain("LOSE");
    expect(result.excluded.find((e) => e.symbol === "LOSE")!.gate).toMatch(/mom/);
  });

  test("missing filing excludes fail-closed, with the gate named", () => {
    const result = runScreen([candidate("NOFIN", { fundamentals: null }), candidate("OK")], CONFIG, "v-test");
    expect(result.excluded).toContainEqual({ symbol: "NOFIN", gate: "no-visible-filing" });
  });

  test("short history excludes fail-closed", () => {
    const result = runScreen([candidate("SHORT", { bars: risingBars(50, 0.002) })], CONFIG, "v-test");
    expect(result.excluded).toContainEqual({ symbol: "SHORT", gate: "insufficient-price-history" });
  });

  /** Trio where TOP has the strongest momentum, so TOP clears the rank gates unambiguously. */
  function trio(topOverrides: Partial<ScreenCandidate>): ScreenCandidate[] {
    return [
      candidate("TOP", { bars: risingBars(320, 0.004), ...topOverrides }),
      candidate("MID", { bars: risingBars(320, 0.002) }),
      candidate("LOW", { bars: risingBars(320, 0.0005) }),
    ];
  }

  test("vetoes are absolute: negative equity, leverage, issuance, accruals", () => {
    const cases: [Partial<FundamentalMetrics>, string][] = [
      [{ negativeEquity: true }, "veto-negative-equity"],
      [{ interestCoverage: 1 }, "veto-leverage"],
      [{ netIssuance: 0.2 }, "veto-net-issuance"],
      [{ accrualsRatio: 0.5 }, "veto-accruals"],
    ];
    for (const [override, gate] of cases) {
      const result = runScreen(trio({ fundamentals: goodFundamentals(override) }), CONFIG, "v-test");
      expect(result.excluded.find((e) => e.symbol === "TOP")?.gate).toBe(gate);
    }
  });

  test("fundamental thresholds gate E/P and ROE", () => {
    const result = runScreen(trio({ fundamentals: goodFundamentals({ epsToPrice: 0.01 }) }), CONFIG, "v-test");
    expect(result.excluded.find((e) => e.symbol === "TOP")?.gate).toBe("ep-min");
  });

  test("shortlist rows carry the factor table, no composite score field", () => {
    const result = runScreen(trio({}), CONFIG, "v-test");
    const row = result.shortlist.find((r) => r.symbol === "TOP")!;
    expect(row).toHaveProperty("mom12_1");
    expect(row).toHaveProperty("epsToPrice");
    expect(row).not.toHaveProperty("score");
  });
});

describe("computeImpliedExpectations (ri-v2)", () => {
  const base = { symbol: "A", ts: T0, screenVersion: "v", wacc: 0.09 };

  test("residual-income branch: implied growth from ACTUAL ROE and P/B", () => {
    // P/B = 4, ROE 30%: g = 0.09 − (0.30−0.09)/3 = 0.02
    const implied = computeImpliedExpectations({ ...base, epsToPrice: 0.05, bookToPrice: 0.25, roe: 0.3 });
    expect(implied.growthBasis).toBe("residual-income");
    expect(implied.impliedRevenueGrowthPct).toBeCloseTo(2.0, 5);
    expect(implied.impliedRoeZeroGrowthPct).toBeCloseTo(36, 5);
    expect(implied.impliedRoePlausible).toBe(true);
    expect(implied.formulaVersion).toBe("ri-v2");
  });

  test("survives the P/B 31 case that broke gordon-v1 — sane growth, flagged zero-growth ROE", () => {
    // NVDA-shaped: P/B ≈ 31.3, ROE 76.3% → g = 0.09 − 0.673/30.3 ≈ 6.78% (finite, citable)
    const implied = computeImpliedExpectations({ ...base, epsToPrice: 0.024, bookToPrice: 1 / 31.3, roe: 0.763 });
    expect(implied.growthBasis).toBe("residual-income");
    expect(implied.impliedRevenueGrowthPct).toBeGreaterThan(6);
    expect(implied.impliedRevenueGrowthPct).toBeLessThan(9);
    expect(implied.impliedRoeZeroGrowthPct).toBeGreaterThan(100);
    expect(implied.impliedRoePlausible).toBe(false); // labeled inadmissible instead of silently reported
  });

  test("gordon fallback below the P/B floor; cheaper price implies less growth", () => {
    const implied = computeImpliedExpectations({ ...base, epsToPrice: 0.05, bookToPrice: 1.2, roe: 0.08 });
    expect(implied.growthBasis).toBe("gordon-ep");
    expect(implied.impliedRevenueGrowthPct).toBeCloseTo(3.81, 1);
    const cheap = computeImpliedExpectations({ ...base, epsToPrice: 0.08, bookToPrice: 1.3, roe: 0.08 });
    expect(cheap.impliedRevenueGrowthPct).toBeLessThan(implied.impliedRevenueGrowthPct);
  });

  test("refuses non-positive inputs", () => {
    expect(() =>
      computeImpliedExpectations({ ...base, epsToPrice: -0.02, bookToPrice: 0.5, roe: 0.1 }),
    ).toThrow(/positive E\/P/);
  });
});
