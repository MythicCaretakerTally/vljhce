import { describe, expect, test } from "vitest";
import type { DailyBar } from "../data/price-store";
import {
  aboveTrend,
  amihudIlliquidity,
  momentumReturn,
  percentileRank,
  realizedVol,
  trailingDollarVolume,
} from "./factors";

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_700_000_000_000;

function flatBars(count: number, close = 100, dollarVolume = 1_000_000): DailyBar[] {
  return Array.from({ length: count }, (_, i) => ({ ts: T0 + i * DAY, close, dollarVolume }));
}

describe("factors", () => {
  test("mom-12-1 measures far-to-near return, skipping the last month", () => {
    // 300 bars: 100 for the first 100 bars, then 200 — the jump is inside the lookback window.
    const bars = flatBars(300).map((b, i) => (i >= 100 ? { ...b, close: 200 } : b));
    expect(momentumReturn(bars, 12, 1)!).toBeCloseTo(1.0, 5); // near(21 bars ago)=200, far(273 bars ago)=100
  });

  test("mom-12-1 ignores a move that happened entirely inside the skip month", () => {
    const bars = flatBars(300).map((b, i) => (i >= 285 ? { ...b, close: 200 } : b));
    expect(momentumReturn(bars, 12, 1)!).toBeCloseTo(0, 5);
  });

  test("momentum needs enough history", () => {
    expect(momentumReturn(flatBars(100), 12, 1)).toBeNull();
  });

  test("aboveTrend compares last close to the trailing mean", () => {
    const rising = flatBars(200).map((b, i) => ({ ...b, close: 100 + i }));
    expect(aboveTrend(rising, 200)).toBe(true);
    const falling = flatBars(200).map((b, i) => ({ ...b, close: 300 - i }));
    expect(aboveTrend(falling, 200)).toBe(false);
    expect(aboveTrend(flatBars(10), 200)).toBeNull();
  });

  test("realizedVol is zero for a flat series and positive for a noisy one", () => {
    expect(realizedVol(flatBars(70), 63)).toBeCloseTo(0);
    const noisy = flatBars(70).map((b, i) => ({ ...b, close: i % 2 === 0 ? 100 : 105 }));
    expect(realizedVol(noisy, 63)!).toBeGreaterThan(0.5);
  });

  test("amihud is higher when the same move trades on less volume", () => {
    const move = (dollarVolume: number) =>
      flatBars(70, 100, dollarVolume).map((b, i) => ({ ...b, close: i % 2 === 0 ? 100 : 102 }));
    const thin = amihudIlliquidity(move(1_000), 63)!;
    const deep = amihudIlliquidity(move(1_000_000), 63)!;
    expect(thin).toBeGreaterThan(deep);
  });

  test("amihud refuses a zero-volume day", () => {
    const bars = flatBars(70);
    bars[50] = { ...bars[50]!, dollarVolume: 0 };
    expect(amihudIlliquidity(bars, 63)).toBeNull();
  });

  test("trailingDollarVolume averages the window", () => {
    expect(trailingDollarVolume(flatBars(30, 100, 5_000), 21)).toBe(5_000);
  });

  test("percentileRank", () => {
    expect(percentileRank(5, [1, 2, 3, 4])).toBe(1);
    expect(percentileRank(0, [1, 2, 3, 4])).toBe(0);
    expect(percentileRank(3, [1, 2, 3, 4])).toBe(0.5);
  });
});
