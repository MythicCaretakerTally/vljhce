// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import { mintCapability } from "../core/tiers";
import { fixtureDraftPlan } from "../debate/fixtures";
import type { CostConfig } from "../exec/cost-ruler";
import { PaperBook } from "../exec/paper-book";
import type { Limits } from "../policy/limits";
import { savePlan } from "../orders/plan-author";
import { anniversariesDue, inEarningsBlackout, scanBands } from "./monitor";

const T0 = 1_700_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const COSTS: CostConfig = { frictionBps: { kr: 25, us: 15, coin: 30 } };
const LIMITS: Limits = {
  perNameCapPct: 8,
  perSectorCapPct: 25,
  perThemeCapPct: 30,
  factorTiltCapPct: 50,
  addTranchesMax: 3,
  monthlyTurnoverBudgetPct: 10,
  twoKeyThresholdKrw: 5_000_000,
  reentryCooldownMonths: 6,
  disagreementWeightK: 0.8,
  earningsBlackout: { daysBefore: 5, daysAfter: 2 },
};

const plan = savePlan(
  {
    draft: fixtureDraftPlan(),
    symbol: "005930",
    market: "kr",
    thesisId: "t-1",
    universeVersion: "u-1",
    entry: { ts: T0, price: 100 },
    disagreementScore: 0,
  },
  mintCapability("owner", "human", "T3"),
  LIMITS,
);

describe("scanBands", () => {
  function bookAt(): PaperBook {
    const book = new PaperBook(COSTS, { market: "kr", capital: 1_000_000 });
    book.applyTargets([{ symbol: "005930", weightPct: 2 }], { "005930": 100 }, T0);
    return book;
  }

  test("emits a stop notice below the band, nothing in WAIT", () => {
    const book = bookAt();
    const notices = scanBands([{ plan, addsUsed: 0 }], book, { "005930": 75 }, T0 + DAY);
    expect(notices).toEqual([
      { symbol: "005930", planHash: plan.planHash, band: "stop", retVsBasisPct: -25, governingMonths: 3 },
    ]);
    expect(scanBands([{ plan, addsUsed: 0 }], book, { "005930": 101 }, T0 + DAY)).toEqual([]);
  });

  test("missing price emits nothing (freshness alarm's job), never guesses", () => {
    const book = bookAt();
    expect(scanBands([{ plan, addsUsed: 0 }], book, {}, T0 + DAY)).toEqual([]);
  });
});

describe("anniversariesDue", () => {
  test("returns unreviewed horizons whose date has passed", () => {
    expect(anniversariesDue(plan, T0 + 95 * DAY, [])).toEqual([3]);
    expect(anniversariesDue(plan, T0 + 200 * DAY, [3])).toEqual([6]);
    expect(anniversariesDue(plan, T0 + 400 * DAY, [3, 6, 12])).toEqual([]);
    expect(anniversariesDue(plan, T0 + 40 * 30 * DAY, [3, 6, 12, 24])).toEqual([36]);
  });
});

describe("inEarningsBlackout", () => {
  const earnings = T0 + 100 * DAY;
  const window = LIMITS.earningsBlackout;

  test("inside [-5, +2] days is blackout; outside is not", () => {
    expect(inEarningsBlackout([earnings], earnings - 5 * DAY, window)).toBe(true);
    expect(inEarningsBlackout([earnings], earnings + 2 * DAY, window)).toBe(true);
    expect(inEarningsBlackout([earnings], earnings - 6 * DAY, window)).toBe(false);
    expect(inEarningsBlackout([earnings], earnings + 3 * DAY, window)).toBe(false);
    expect(inEarningsBlackout([], earnings, window)).toBe(false);
  });
});
