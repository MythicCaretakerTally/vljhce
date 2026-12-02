// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import { parseYahooDaily } from "./yahoo";
import { krFiscalAvailabilityMs, parseDartAmount, parseDartAnnual, parseDartShares, toFundamentalPoints } from "./dart";
import { parseCompanyFacts } from "./edgar";

const DAY = 86_400_000;

describe("yahoo parser", () => {
  const now = Date.UTC(2026, 7, 1);
  const day = (n: number) => Math.floor((now - n * DAY) / 1000);

  test("parses closes, skips null holidays, drops the forming bar", () => {
    const json = {
      chart: {
        result: [
          {
            timestamp: [day(3), day(2), day(1), day(0)],
            indicators: { quote: [{ close: [100, null, 102, 103], volume: [1000, null, 1200, 900] }] },
          },
        ],
      },
    };
    const bars = parseYahooDaily(json, now);
    expect(bars.map((b) => b.close)).toEqual([100, 102]); // null skipped, forming bar (day 0) dropped
    expect(bars[0]!.dollarVolume).toBe(100 * 1000);
  });

  test("garbage → empty", () => {
    expect(parseYahooDaily({}, now)).toEqual([]);
    expect(parseYahooDaily(null, now)).toEqual([]);
  });
});

describe("dart parser", () => {
  test("amount strings incl. parens and commas", () => {
    expect(parseDartAmount("1,234")).toBe(1234);
    expect(parseDartAmount("(4,480)")).toBe(-4480);
    expect(parseDartAmount("-")).toBeUndefined();
    expect(parseDartAmount("")).toBeUndefined();
  });

  test("annual body picked by (sj_div, account_id); error body → undefined", () => {
    const body = {
      status: "000",
      list: [
        { sj_div: "BS", account_id: "ifrs-full_Assets", thstrm_amount: "1,000" },
        { sj_div: "BS", account_id: "ifrs-full_Equity", thstrm_amount: "600" },
        { sj_div: "CIS", account_id: "ifrs-full_ProfitLoss", thstrm_amount: "50" },
        { sj_div: "CF", account_id: "ifrs-full_CashFlowsFromUsedInOperatingActivities", thstrm_amount: "70" },
        { sj_div: "CIS", account_id: "dart_OperatingIncomeLoss", thstrm_amount: "80" },
        { sj_div: "CIS", account_id: "ifrs-full_FinanceCosts", thstrm_amount: "5" },
        { sj_div: "CIS", account_id: "ifrs-full_Revenue", thstrm_amount: "2,000" },
        // SCE section equity must NOT shadow the BS total:
        { sj_div: "SCE", account_id: "ifrs-full_Equity", thstrm_amount: "999999" },
      ],
    };
    const annual = parseDartAnnual(body, 2024)!;
    expect(annual).toMatchObject({ assets: 1000, equity: 600, netIncome: 50, cfo: 70, operatingIncome: 80, financeCosts: 5, revenue: 2000 });
    expect(parseDartAnnual({ status: "013" }, 2024)).toBeUndefined();
  });

  test("shares: common row only", () => {
    const body = { status: "000", list: [{ se: "우선주", istc_totqy: "10" }, { se: "보통주", istc_totqy: "5,969,782,550" }] };
    expect(parseDartShares(body)).toBe(5_969_782_550);
  });

  test("toFundamentalPoints: PIT availability Apr 1 next year; missing core drops with caveat", () => {
    const good = { year: 2024, assets: 1000, equity: 600, netIncome: 50, cfo: 70, operatingIncome: 80, financeCosts: 5, revenue: 2000 };
    const bad = { year: 2023, assets: undefined, equity: 600, netIncome: 50, cfo: 70, operatingIncome: 80, financeCosts: 5, revenue: 2000 };
    const { points, caveats } = toFundamentalPoints([good, bad], { 2024: 100 });
    expect(points).toHaveLength(1);
    expect(points[0]!.availabilityTs).toBe(Date.UTC(2025, 3, 1));
    expect(points[0]!.eps).toBeCloseTo(0.5);
    expect(points[0]!.bookValuePerShare).toBeCloseTo(6);
    expect(caveats.some((c) => c.includes("2023"))).toBe(true);
  });

  test("missing financeCosts disarms the leverage veto LOUDLY, not silently", () => {
    const noInt = { year: 2024, assets: 1000, equity: 600, netIncome: 50, cfo: 70, operatingIncome: 80, financeCosts: undefined, revenue: undefined };
    const { points, caveats } = toFundamentalPoints([noInt], { 2024: 100 });
    expect(points[0]!.interestExpense).toBe(0);
    expect(caveats.some((c) => c.includes("DISARMED"))).toBe(true);
  });

  test("krFiscalAvailabilityMs", () => {
    expect(krFiscalAvailabilityMs(2024)).toBe(Date.UTC(2025, 3, 1));
  });
});

describe("edgar parser", () => {
  function fact(concept: string, rows: object[], unit = "USD") {
    return { [concept]: { units: { [unit]: rows } } };
  }
  const fy = (end: string, val: number, filed: string) => ({ end, val, fy: 2024, fp: "FY", form: "10-K", filed });

  test("annual FY rows → PIT points keyed by the ACTUAL filing date", () => {
    const json = {
      facts: {
        "us-gaap": {
          ...fact("Assets", [fy("2024-09-28", 365e9, "2024-11-01")]),
          ...fact("StockholdersEquity", [fy("2024-09-28", 57e9, "2024-11-01")]),
          ...fact("NetIncomeLoss", [fy("2024-09-28", 94e9, "2024-11-01")]),
          ...fact("NetCashProvidedByUsedInOperatingActivities", [fy("2024-09-28", 118e9, "2024-11-01")]),
          ...fact("OperatingIncomeLoss", [fy("2024-09-28", 123e9, "2024-11-01")]),
          ...fact("InterestExpense", [fy("2024-09-28", 3e9, "2024-11-01")]),
          ...fact("WeightedAverageNumberOfDilutedSharesOutstanding", [fy("2024-09-28", 15.4e9, "2024-11-01")], "shares"),
        },
      },
    };
    const { points, caveats } = parseCompanyFacts(json);
    expect(points).toHaveLength(1);
    expect(points[0]!.availabilityTs).toBe(Date.parse("2024-11-01T00:00:00Z"));
    expect(points[0]!.eps).toBeCloseTo(94e9 / 15.4e9);
    expect(caveats).toEqual([]);
  });

  test("quarterly (10-Q) rows are ignored; missing core drops the year", () => {
    const json = {
      facts: {
        "us-gaap": {
          ...fact("Assets", [
            { end: "2024-06-29", val: 350e9, fy: 2024, fp: "Q3", form: "10-Q", filed: "2024-08-01" },
            fy("2024-09-28", 365e9, "2024-11-01"),
          ]),
        },
      },
    };
    const { points, caveats } = parseCompanyFacts(json);
    expect(points).toEqual([]);
    expect(caveats).toHaveLength(1); // only the FY row reaches the assembly stage, then drops on missing fields
  });
});
