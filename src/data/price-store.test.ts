// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import { PriceStore } from "./price-store";

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_700_000_000_000;
const KEY = { market: "kr" as const, symbol: "005930" };

function bars(count: number, startTs = T0): { ts: number; close: number; dollarVolume: number }[] {
  return Array.from({ length: count }, (_, i) => ({
    ts: startTs + i * DAY,
    close: 100 + i,
    dollarVolume: 1_000_000,
  }));
}

describe("PriceStore", () => {
  test("imports and reads PIT — future bars are invisible", () => {
    const store = new PriceStore();
    store.importSeries(KEY, bars(10));
    expect(store.barsAsOf(KEY, T0 + 4 * DAY)).toHaveLength(5);
    expect(store.lastBar(KEY, T0 + 4 * DAY)!.close).toBe(104);
  });

  test("coverage-monotone: a shrinking import is refused", () => {
    const store = new PriceStore();
    store.importSeries(KEY, bars(10));
    // re-import of a subset merges (never shrinks) — allowed
    store.importSeries(KEY, bars(3));
    expect(store.barsAsOf(KEY, T0 + 100 * DAY)).toHaveLength(10);
  });

  test("corrections win on ts conflict but coverage only grows", () => {
    const store = new PriceStore();
    store.importSeries(KEY, bars(5));
    store.importSeries(KEY, [{ ts: T0 + 2 * DAY, close: 999, dollarVolume: 5 }]);
    const all = store.barsAsOf(KEY, T0 + 10 * DAY);
    expect(all).toHaveLength(5);
    expect(all[2]!.close).toBe(999);
  });

  test("duplicate ts inside one import is refused", () => {
    const store = new PriceStore();
    expect(() =>
      store.importSeries(KEY, [
        { ts: T0, close: 1, dollarVolume: 1 },
        { ts: T0, close: 2, dollarVolume: 1 },
      ]),
    ).toThrow(/duplicate bar/);
  });

  test("freshness: missing series and old bars are stale", () => {
    const store = new PriceStore();
    expect(store.isFresh(KEY, T0, 2 * DAY)).toBe(false);
    store.importSeries(KEY, bars(5));
    const lastTs = T0 + 4 * DAY;
    expect(store.isFresh(KEY, lastTs + DAY, 2 * DAY)).toBe(true);
    expect(store.isFresh(KEY, lastTs + 3 * DAY, 2 * DAY)).toBe(false);
  });

  test("serialization roundtrip preserves bars and PIT reads", () => {
    const store = new PriceStore();
    store.importSeries(KEY, bars(5));
    const revived = PriceStore.fromJSON(store.toJSON());
    expect(revived.barsAsOf(KEY, T0 + 10 * DAY)).toEqual(store.barsAsOf(KEY, T0 + 10 * DAY));
  });

  test("symbols lists per market", () => {
    const store = new PriceStore();
    store.importSeries(KEY, bars(1));
    store.importSeries({ market: "us", symbol: "AAPL" }, bars(1));
    expect(store.symbols("kr")).toEqual(["005930"]);
    expect(store.symbols("us")).toEqual(["AAPL"]);
  });
});
