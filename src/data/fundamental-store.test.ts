import { describe, expect, test } from "vitest";
import type { FundamentalPoint } from "./fundamental-store";
import { FundamentalStore } from "./fundamental-store";

const DAY = 24 * 60 * 60 * 1000;
const YEAR = 365 * DAY;
const T0 = 1_600_000_000_000;
const KEY = { market: "kr" as const, symbol: "005930" };

function point(yearIdx: number, overrides: Partial<FundamentalPoint> = {}): FundamentalPoint {
  return {
    fiscalDate: T0 + yearIdx * YEAR,
    availabilityTs: T0 + yearIdx * YEAR + 90 * DAY, // filed ~a quarter later
    eps: 5000,
    bookValuePerShare: 50_000,
    netIncome: 30e12,
    totalEquity: 300e12,
    totalAssets: 400e12,
    operatingCashFlow: 40e12,
    operatingIncome: 35e12,
    interestExpense: 1e12,
    sharesOutstanding: 6e9,
    revenue: null,
    ...overrides,
  };
}

describe("FundamentalStore", () => {
  test("PIT: a filed-later point is invisible before availabilityTs", () => {
    const store = new FundamentalStore();
    store.import(KEY, [point(0)]);
    const beforeFiling = T0 + 10 * DAY; // after fiscalDate, before availability
    expect(store.latestAsOf(KEY, beforeFiling)).toBeNull();
    expect(store.latestAsOf(KEY, T0 + 91 * DAY)).not.toBeNull();
  });

  test("PIT: a later correction does not erase the filing visible before it", () => {
    const store = new FundamentalStore();
    store.import(KEY, [point(0)]);
    store.import(KEY, [point(0, { availabilityTs: T0 + 180 * DAY, eps: 6000 })]);

    expect(store.latestAsOf(KEY, T0 + 120 * DAY)?.eps).toBe(5000);
    expect(store.latestAsOf(KEY, T0 + 181 * DAY)?.eps).toBe(6000);
  });

  test("availabilityTs before fiscalDate is refused at import", () => {
    const store = new FundamentalStore();
    expect(() => store.import(KEY, [point(0, { availabilityTs: T0 - DAY })])).toThrow(/PIT violation/);
  });

  test("metrics: E/P, B/P, ROE from the latest visible point", () => {
    const store = new FundamentalStore();
    store.import(KEY, [point(0)]);
    const m = store.metricsAsOf(KEY, T0 + YEAR, 70_000)!;
    expect(m.epsToPrice).toBeCloseTo(5000 / 70_000);
    expect(m.bookToPrice).toBeCloseTo(50_000 / 70_000);
    expect(m.roe).toBeCloseTo(0.1);
    expect(m.negativeEquity).toBe(false);
  });

  test("no visible filing ⇒ null (screen excludes, never estimates)", () => {
    const store = new FundamentalStore();
    expect(store.metricsAsOf(KEY, T0, 70_000)).toBeNull();
  });

  test("3y ROE floor needs 3 visible annual points", () => {
    const store = new FundamentalStore();
    store.import(KEY, [point(0), point(1, { netIncome: 15e12 })]);
    expect(store.metricsAsOf(KEY, T0 + 2 * YEAR, 70_000)!.roeFloor).toBeNull();
    store.import(KEY, [point(2, { netIncome: 45e12 })]);
    const m = store.metricsAsOf(KEY, T0 + 3 * YEAR, 70_000)!;
    expect(m.roeFloor).toBeCloseTo(0.05); // the 15e12/300e12 year
  });

  test("accruals, asset growth, net issuance, interest coverage", () => {
    const store = new FundamentalStore();
    store.import(KEY, [
      point(0, { totalAssets: 400e12, sharesOutstanding: 6e9 }),
      point(1, { totalAssets: 440e12, sharesOutstanding: 6.3e9, netIncome: 30e12, operatingCashFlow: 10e12 }),
    ]);
    const m = store.metricsAsOf(KEY, T0 + 2 * YEAR, 70_000)!;
    expect(m.assetGrowth).toBeCloseTo(0.1);
    expect(m.netIssuance).toBeCloseTo(0.05);
    expect(m.accrualsRatio).toBeCloseTo((30e12 - 10e12) / 440e12);
    expect(m.interestCoverage).toBeCloseTo(35);
  });

  test("serialization roundtrip preserves PIT visibility", () => {
    const store = new FundamentalStore();
    store.import(KEY, [point(0)]);
    const revived = FundamentalStore.fromJSON(store.toJSON());
    expect(revived.latestAsOf(KEY, T0 + 10 * DAY)).toBeNull(); // still invisible before filing
    expect(revived.latestAsOf(KEY, T0 + 91 * DAY)).toEqual(store.latestAsOf(KEY, T0 + 91 * DAY));
  });

  test("zero interest expense reads as Infinity coverage, negative equity flagged", () => {
    const store = new FundamentalStore();
    store.import(KEY, [point(0, { interestExpense: 0, totalEquity: -1e12 })]);
    const m = store.metricsAsOf(KEY, T0 + YEAR, 70_000)!;
    expect(m.interestCoverage).toBe(Infinity);
    expect(m.negativeEquity).toBe(true);
  });
});
