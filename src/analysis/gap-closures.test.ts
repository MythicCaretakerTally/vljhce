// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import { parseDartList, parseEdgarSubmissions } from "../data/adapters/disclosures";
import { PriceStore } from "../data/price-store";
import { computeRegime } from "./market-regime";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 1);

describe("disclosure parsers", () => {
  test("DART list → dated items with KST availability; malformed rows dropped", () => {
    const items = parseDartList({
      status: "000",
      list: [
        { report_nm: "주요사항보고서(유상증자결정)", rcept_dt: "20260730", rcept_no: "20260730000123" },
        { report_nm: "no date row" },
      ],
    });
    expect(items).toHaveLength(1);
    expect(items[0]!.source).toBe("dart-filing");
    expect(new Date(items[0]!.ts).toISOString().slice(0, 10)).toBe("2026-07-30");
    expect(parseDartList({ status: "013" })).toEqual([]);
  });

  test("EDGAR submissions → form + description items", () => {
    const items = parseEdgarSubmissions({
      filings: {
        recent: {
          form: ["8-K", "10-Q"],
          filingDate: ["2026-07-28", "2026-07-01"],
          primaryDocDescription: ["Material definitive agreement", ""],
          accessionNumber: ["a1", "a2"],
        },
      },
    });
    expect(items).toHaveLength(2);
    expect(items[1]!.title).toBe("SEC filing 8-K — Material definitive agreement");
    expect(parseEdgarSubmissions({})).toEqual([]);
  });
});

describe("market regime", () => {
  function series(store: PriceStore, symbol: string, drift: number): void {
    let close = 100;
    store.importSeries(
      { market: "kr", symbol },
      Array.from({ length: 320 }, (_, i) => {
        close *= 1 + drift;
        return { ts: T0 + i * DAY, close, dollarVolume: 1e6 };
      }),
    );
  }

  test("broad uptrend reads bull; broad downtrend reads bear; short data excluded", () => {
    const up = new PriceStore();
    ["A", "B", "C"].forEach((s) => series(up, s, 0.002));
    up.importSeries({ market: "kr", symbol: "SHORT" }, [{ ts: T0, close: 1, dollarVolume: 1 }]);
    const bull = computeRegime(up, "kr", ["A", "B", "C", "SHORT"], T0 + 319 * DAY);
    expect(bull.label).toBe("bull");
    expect(bull.symbolsMeasured).toBe(3); // SHORT lacks history — excluded, not guessed

    const down = new PriceStore();
    ["A", "B", "C"].forEach((s) => series(down, s, -0.002));
    const bear = computeRegime(down, "kr", ["A", "B", "C"], T0 + 319 * DAY);
    expect(bear.label).toBe("bear");
    expect(bear.breadthAbove200dPct).toBe(0);
  });
});
