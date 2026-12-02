import { describe, expect, test } from "vitest";
import type { DailyBar } from "../data/price-store";
import type { NewsItem } from "../data/news-store";
import { calibrationFor, computeCalibration, indicatorFires } from "./news-calibration";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 1);

const news = (day: number, title: string): NewsItem => ({ ts: T0 + day * DAY + 3600_000, title, source: "t", url: "u" });

/** Bars: flat 100, except each day in `drops` starts a −5% step and each in `pops` a +5% step (persisting). */
function barsWithMoves(count: number, drops: number[], pops: number[]): DailyBar[] {
  let close = 100;
  const bars: DailyBar[] = [];
  for (let d = 0; d < count; d++) {
    if (drops.includes(d)) close *= 0.95;
    if (pops.includes(d)) close *= 1.05;
    bars.push({ ts: T0 + d * DAY, close, dollarVolume: 1e6 });
  }
  return bars;
}

describe("indicatorFires", () => {
  test("maps day-grouped items to fired indicators; rumor events do not calibrate", () => {
    const fires = indicatorFires([
      news(1, "Shares plunge after analyst cuts and downgrades"), // negative sentiment day
      news(3, "Company announces merger agreement"), // announced mna
      news(5, "Company reportedly in talks over acquisition"), // rumor mna — excluded
      news(7, "a"), news(7, "b"), news(7, "c"), // attention burst (3 items)
    ]);
    expect([...fires.get(Math.floor(news(1, "").ts / DAY) * DAY)!]).toContain("sent-negative");
    expect([...fires.get(Math.floor(news(3, "").ts / DAY) * DAY)!]).toContain("event-mna");
    const rumorDay = Math.floor(news(5, "").ts / DAY) * DAY;
    expect(fires.get(rumorDay)?.has("event-mna") ?? false).toBe(false);
    expect([...fires.get(Math.floor(news(7, "").ts / DAY) * DAY)!]).toContain("attention-burst");
  });
});

describe("computeCalibration — the 반영율 engine", () => {
  test("negative-sentiment fires followed by drops measure a NEGATIVE excess with low hit rate", () => {
    const negDays = [5, 12, 19, 26];
    const bars = barsWithMoves(60, negDays.map((d) => d + 2), []); // drop lands inside the 5d forward window
    const items = negDays.map((d) => news(d, "Stock plunges as company misses and cuts guidance"));
    const table = computeCalibration([{ symbolKey: "us:X", items, bars }], { computedAt: T0 + 60 * DAY, minSamples: 3 });
    const neg = table.indicators.find((c) => c.indicator === "sent-negative")!;
    expect(neg.status).toBe("measured");
    expect(neg.samples).toBe(4);
    expect(neg.avgExcessFwdPct!).toBeLessThan(0);
    expect(neg.hitRatePositive!).toBeLessThan(0.5);
  });

  test("positive fires before pops measure a POSITIVE excess", () => {
    const posDays = [6, 14, 22, 30];
    const bars = barsWithMoves(60, [], posDays.map((d) => d + 2));
    const items = posDays.map((d) => news(d, "Shares surge as company beats and raises outlook"));
    const table = computeCalibration([{ symbolKey: "us:Y", items, bars }], { computedAt: T0 + 60 * DAY, minSamples: 3 });
    const pos = table.indicators.find((c) => c.indicator === "sent-positive")!;
    expect(pos.status).toBe("measured");
    expect(pos.avgExcessFwdPct!).toBeGreaterThan(0);
    expect(pos.hitRatePositive!).toBeGreaterThan(0.5);
  });

  test("insufficient samples withhold the value — no fabricated priors", () => {
    const bars = barsWithMoves(60, [], []);
    const table = computeCalibration(
      [{ symbolKey: "us:Z", items: [news(5, "Company announces merger agreement")], bars }],
      { computedAt: T0 + 60 * DAY, minSamples: 8 },
    );
    const mna = table.indicators.find((c) => c.indicator === "event-mna")!;
    expect(mna.status).toBe("insufficient");
    expect(mna.samples).toBe(1);
    expect(mna.avgExcessFwdPct).toBeNull();
    expect(mna.hitRatePositive).toBeNull();
  });

  test("calibrationFor returns only currently-fired indicators", () => {
    const bars = barsWithMoves(60, [], []);
    const table = computeCalibration([{ symbolKey: "us:Z", items: [], bars }], { computedAt: T0, minSamples: 3 });
    const rows = calibrationFor(table, ["sent-negative", "event-guidance"]);
    expect(rows.map((r) => r.indicator).sort()).toEqual(["event-guidance", "sent-negative"]);
  });
});
