// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import type { Limits } from "../policy/limits";
import { HORIZON_MONTHS } from "../schemas/plan";
import type { HorizonPlan } from "../schemas/plan";
import type { PlanReviewResult } from "./plan-review";
import type { PortfolioSnapshot } from "./portfolio-snapshot";
import { deriveRecommendation } from "./recommendation-engine";
import { createReviewRegistration } from "./review-registration";
import type { HoldingReview, StrategyReview } from "./review-schemas";

const T0 = 1_700_000_000_000;
const PLAN_HASH = "a".repeat(16);
const SOURCE_HASH = "b".repeat(64);
const CONFIG_HASH = "c".repeat(16);

const LIMITS: Limits = {
  perNameCapPct: 8,
  perSectorCapPct: 25,
  perThemeCapPct: 30,
  factorTiltCapPct: 50,
  addTranchesMax: 3,
  monthlyTurnoverBudgetPct: 10,
  twoKeyThresholdKrw: 1_000_000,
  reentryCooldownMonths: 6,
  disagreementWeightK: 0.8,
  earningsBlackout: { daysBefore: 5, daysAfter: 2 },
};

function plan(): HorizonPlan {
  return {
    symbol: "005930",
    market: "kr",
    planHash: PLAN_HASH,
    thesisId: "thesis-1",
    universeVersion: "universe-1",
    entry: { ts: T0, price: 100, weightPct: 5 },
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
    maxWeightPct: 8,
    themeTags: ["semiconductor"],
    createdBy: "human",
    approvedTs: T0,
  };
}

function holding(decision: HoldingReview["decision"] = "recommend"): HoldingReview {
  return {
    symbol: "005930",
    market: "kr",
    priceTs: T0,
    price: 100,
    marketValue: 5_000_000,
    currentWeightPct: 5,
    freshness: decision === "recommend" ? "fresh" : "stale",
    sourceDigest: SOURCE_HASH,
    decision,
    noDecisionReasons: decision === "recommend" ? [] : ["stale-price"],
  };
}

function snapshot(decision: PortfolioSnapshot["decision"] = "recommend"): PortfolioSnapshot {
  return {
    asOfTs: T0,
    sourceDigest: SOURCE_HASH,
    paperBookId: "paper-main",
    benchmarkId: "kospi-200",
    benchmarkWindowStartTs: T0 - 30 * 24 * 60 * 60 * 1000,
    decision,
    noDecisionReasons: decision === "recommend" ? [] : ["005930:stale-price"],
    cash: 95_000_000,
    equity: 100_000_000,
    cumulativeFriction: 0,
    portfolioReturnPct: 1,
    benchmarkReturnPct: 0.5,
    excessReturnPct: 0.5,
    drawdownPct: -1,
    holdings: [
      {
        ...holding(decision),
        qty: 50_000,
        basisPrice: 90,
        unrealizedReturnPct: (100 / 90 - 1) * 100,
        fundamentalEps: 10,
        fundamentalAvailabilityTs: T0 - 1,
        planHash: PLAN_HASH,
        checkpointStatus: "pending-review",
        sector: "technology",
        themes: ["semiconductor"],
      },
    ],
    sectorExposurePct: { technology: 5 },
    themeExposurePct: { semiconductor: 5 },
  };
}

function strategy(
  bandState: StrategyReview["bandState"],
  checkpointStatus: StrategyReview["checkpointStatus"] = "met",
): StrategyReview {
  return {
    symbol: "005930",
    planHash: PLAN_HASH,
    horizonMonths: 12,
    checkpointStatus,
    bandState,
    evidenceRefs: ["filing:fy"],
    decision: "recommend",
    noDecisionReasons: [],
  };
}

function planReview(
  bandState: StrategyReview["bandState"],
  checkpointStatus: StrategyReview["checkpointStatus"] = "met",
): PlanReviewResult {
  return {
    symbol: "005930",
    planHash: PLAN_HASH,
    activeHorizonMonths: 12,
    decision: "recommend",
    noDecisionReasons: [],
    rows: [strategy(bandState, checkpointStatus)],
  };
}

function registration(benchmarkId = "kospi-200") {
  return createReviewRegistration({
    registrationId: "monthly-main",
    trigger: { type: "monthly", period: "2026-08" },
    registeredAtTs: T0 - 1,
    benchmarkId,
    paperBookId: "paper-main",
    policyVersion: "limits-v1",
    decisionRule: "checkpoint-policy-headroom-v1",
    earlyStopRule: "data-integrity-or-policy-breach",
    sourceDigests: [SOURCE_HASH],
    configDigests: [CONFIG_HASH],
    planHashes: [PLAN_HASH],
  });
}

function input(bandState: StrategyReview["bandState"]) {
  return {
    snapshot: snapshot(),
    planReview: planReview(bandState),
    plan: plan(),
    registration: registration(),
    limits: LIMITS,
    turnoverUsedPct: 2,
    disagreementWeightCapPct: 7,
    factorTiltExposurePct: 0,
    configDigest: CONFIG_HASH,
    policyVersion: "limits-v1",
  };
}

describe("recommendation engine", () => {
  test("derives maintain, reduce, and review-thesis directions", () => {
    expect(deriveRecommendation(input("wait"))).toMatchObject({
      direction: "maintain",
      minWeightPct: 5,
      maxWeightPct: 5,
      riskDirection: null,
    });
    expect(
      deriveRecommendation({
        ...input("stop"),
        turnoverUsedPct: 50,
      }),
    ).toMatchObject({
      direction: "reduce",
      minWeightPct: 0,
      maxWeightPct: 5,
      riskDirection: "reduce",
      requiresTwoKey: false,
    });
    expect(
      deriveRecommendation({
        ...input("wait"),
        planReview: planReview("wait", "missed"),
      }),
    ).toMatchObject({
      direction: "review-thesis",
      riskDirection: null,
    });
  });

  test("bounds increases by every deterministic policy headroom", () => {
    const recommendation = deriveRecommendation(input("add"));

    expect(recommendation).toMatchObject({
      direction: "increase",
      currentWeightPct: 5,
      minWeightPct: 5,
      maxWeightPct: 7,
      riskDirection: "increase",
      requiresTwoKey: true,
      decision: "recommend",
    });
  });

  test("returns no-decision for stale or unregistered evidence", () => {
    expect(
      deriveRecommendation({
        ...input("wait"),
        snapshot: snapshot("no-decision"),
      }),
    ).toMatchObject({
      decision: "no-decision",
      minWeightPct: null,
      maxWeightPct: null,
    });
    expect(
      deriveRecommendation({
        ...input("wait"),
        registration: registration("sp-500"),
      }),
    ).toMatchObject({
      decision: "no-decision",
      noDecisionReasons: expect.arrayContaining(["benchmark-registration-mismatch"]),
    });
  });

  test("rejects invalid limits instead of using defaults", () => {
    expect(() =>
      deriveRecommendation({
        ...input("wait"),
        limits: { ...LIMITS, perNameCapPct: -1 },
      }),
    ).toThrow();

    expect(() =>
      deriveRecommendation({
        ...input("wait"),
        registration: { ...registration(), benchmarkId: "tampered-benchmark" },
      }),
    ).toThrow(/registration hash mismatch/);
  });
});
