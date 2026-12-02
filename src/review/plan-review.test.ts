// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import { HORIZON_MONTHS } from "../schemas/plan";
import type { HorizonPlan } from "../schemas/plan";
import { reviewPlanCheckpoints } from "./plan-review";

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_700_000_000_000;
const PLAN_HASH = "a".repeat(16);

function plan(stopAt12 = -20): HorizonPlan {
  return {
    symbol: "005930",
    market: "kr",
    planHash: PLAN_HASH,
    thesisId: "thesis-1",
    universeVersion: "universe-1",
    entry: { ts: T0, price: 100, weightPct: 5 },
    horizons: HORIZON_MONTHS.map((months) => ({
      months,
      stopLossPct: months === 12 ? stopAt12 : -20 + HORIZON_MONTHS.indexOf(months),
      addBelowPct: -10,
      waitBand: [-5, 15],
      takeProfitPct: 25,
      takeFraction: 0.5,
      thesisCheckpoint: `checkpoint-${months}`,
      ...(months === 36 ? { terminalReview: true } : {}),
    })),
    addTranchesMax: 2,
    maxWeightPct: 8,
    themeTags: ["semiconductor"],
    createdBy: "human",
    approvedTs: T0,
  };
}

describe("plan checkpoint review", () => {
  test("records met, missed, and not-yet-due checkpoints in canonical order", () => {
    const result = reviewPlanCheckpoints({
      plan: plan(),
      asOfTs: T0 + 7 * 30 * DAY,
      currentReturnPct: 0,
      addsUsed: 0,
      checkpointEvidence: {
        3: { status: "met", evidenceRef: "filing:q1" },
        6: { status: "missed", evidenceRef: "filing:q2" },
      },
    });

    expect(result.activeHorizonMonths).toBe(12);
    expect(result.rows.map((row) => row.horizonMonths)).toEqual(HORIZON_MONTHS);
    expect(result.rows.map((row) => row.checkpointStatus)).toEqual([
      "met",
      "missed",
      "unknown",
      "unknown",
      "unknown",
    ]);
    expect(result.rows.every((row) => row.bandState === "wait")).toBe(true);
    expect(result.decision).toBe("recommend");
  });

  test("missing due evidence produces an explicit no-decision", () => {
    const result = reviewPlanCheckpoints({
      plan: plan(),
      asOfTs: T0 + 7 * 30 * DAY,
      currentReturnPct: 0,
      addsUsed: 0,
      checkpointEvidence: {
        3: { status: "met", evidenceRef: "filing:q1" },
      },
    });

    expect(result.decision).toBe("no-decision");
    expect(result.noDecisionReasons).toContain("missing-checkpoint-evidence:6");
    expect(result.rows.find((row) => row.horizonMonths === 6)).toMatchObject({
      checkpointStatus: "unknown",
      decision: "no-decision",
      noDecisionReasons: ["missing-checkpoint-evidence"],
    });
  });

  test("classifies band states without creating proposals", () => {
    const result = reviewPlanCheckpoints({
      plan: plan(),
      asOfTs: T0 + 31 * DAY,
      currentReturnPct: -25,
      addsUsed: 0,
      checkpointEvidence: {},
    });

    expect(result.rows.every((row) => row.bandState === "stop")).toBe(true);
  });

  test("fails closed when a revised stop becomes looser", () => {
    const previous = plan(-20);
    const revised = { ...plan(-25), planHash: "b".repeat(16) };
    const result = reviewPlanCheckpoints({
      plan: revised,
      previousPlan: previous,
      asOfTs: T0 + 13 * 30 * DAY,
      currentReturnPct: 0,
      addsUsed: 0,
      checkpointEvidence: {
        3: { status: "met", evidenceRef: "filing:q1" },
        6: { status: "met", evidenceRef: "filing:q2" },
        12: { status: "met", evidenceRef: "filing:fy" },
      },
    });

    expect(result.decision).toBe("no-decision");
    expect(result.noDecisionReasons).toContain("stop-loosened:12");
  });

  test("unavailable return evidence keeps bands unknown", () => {
    const result = reviewPlanCheckpoints({
      plan: plan(),
      asOfTs: T0 + 31 * DAY,
      currentReturnPct: null,
      addsUsed: 0,
      checkpointEvidence: {},
    });

    expect(result.decision).toBe("no-decision");
    expect(result.rows.every((row) => row.bandState === "unknown")).toBe(true);
    expect(result.noDecisionReasons).toContain("current-return-unavailable");
  });
});
