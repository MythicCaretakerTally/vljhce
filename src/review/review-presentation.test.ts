// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import type { Limits } from "../policy/limits";
import { HORIZON_MONTHS } from "../schemas/plan";
import type { HorizonPlan } from "../schemas/plan";
import { buildConsoleReviewPack } from "./console-review-pack";
import { presentReviewPack } from "./review-presentation";
import { portfolioReviewPackSchema } from "./review-schemas";

const T0 = 1_700_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const SOURCE_HASH = "a".repeat(64);
const CONFIG_HASH = "b".repeat(16);
const PLAN_HASH = "c".repeat(16);
const REVIEW_HASH = "d".repeat(64);
const PACK_HASH = "e".repeat(64);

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

function plan(): HorizonPlan {
  return {
    symbol: "005930",
    market: "kr",
    planHash: PLAN_HASH,
    thesisId: "thesis-1",
    universeVersion: "universe-1",
    entry: { ts: T0, price: 70_000, weightPct: 5 },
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

function reviewPack() {
  return portfolioReviewPackSchema.parse({
    artifactType: "portfolio-review-pack",
    reviewId: REVIEW_HASH,
    packHash: PACK_HASH,
    registrationId: "monthly-main",
    asOfTs: T0,
    trigger: { type: "monthly", period: "2023-11" },
    sourceDigests: [SOURCE_HASH],
    configDigests: [CONFIG_HASH],
    planHashes: [PLAN_HASH],
    benchmarkId: "kospi-200",
    paperBookId: "paper-main",
    policyVersion: "limits-v1",
    decision: "no-decision",
    noDecisionReasons: ["snapshot:005930:stale-price"],
    holdings: [
      {
        symbol: "005930",
        market: "kr",
        priceTs: T0 - 2 * DAY,
        price: 70_000,
        marketValue: 5_000_000,
        currentWeightPct: 5,
        freshness: "stale",
        sourceDigest: SOURCE_HASH,
        decision: "no-decision",
        noDecisionReasons: ["stale-price"],
      },
    ],
    exposure: {
      sectors: [{ name: "technology", weightPct: 5 }],
      themes: [{ name: "semiconductor", weightPct: 5 }],
    },
    strategies: [
      {
        symbol: "005930",
        planHash: PLAN_HASH,
        horizonMonths: 12,
        checkpointStatus: "unknown",
        bandState: "unknown",
        evidenceRefs: [],
        decision: "no-decision",
        noDecisionReasons: ["missing-checkpoint-evidence"],
      },
    ],
    recommendations: [
      {
        symbol: "005930",
        direction: "review-thesis",
        currentWeightPct: 5,
        minWeightPct: null,
        maxWeightPct: null,
        riskDirection: null,
        requiresTwoKey: false,
        reasons: ["insufficient deterministic evidence"],
        decision: "no-decision",
        noDecisionReasons: ["stale-price"],
      },
    ],
    benchmark: {
      startTs: T0 - 30 * DAY,
      endTs: T0,
      portfolioReturnPct: null,
      benchmarkReturnPct: null,
    },
    evidenceRefs: [],
    dissentRefs: [],
    residualRisks: ["paper-only"],
  });
}

describe("review presentation", () => {
  test("builds the same fail-closed artifact for console data with no equity history", () => {
    const input = {
      asOfTs: T0,
      benchmark: {
        id: "kospi-200",
        windowStartTs: T0 - 30 * DAY,
        returnPct: 1.5,
      },
      paperBookId: "paper-main",
      paperEquity: 100_000_000,
      policyVersion: "limits-v1",
      limits: LIMITS,
      positions: [
        {
          plan: plan(),
          priceTs: T0,
          price: 70_000,
          marketValue: 5_000_000,
          currentWeightPct: 5,
          sector: "technology",
          themes: ["semiconductor"],
          fundamentalAvailable: true,
          dissentRef: "debate:thesis-1",
        },
      ],
    };

    const first = buildConsoleReviewPack(input);
    const second = buildConsoleReviewPack(input);

    expect(first).toEqual(second);
    expect(first.decision).toBe("no-decision");
    expect(first.noDecisionReasons).toContain(
      "snapshot:missing-equity-window-start",
    );
    expect(first.recommendations).toMatchObject([
      {
        symbol: "005930",
        decision: "no-decision",
        minWeightPct: null,
        maxWeightPct: null,
      },
    ]);
  });

  test("renders a deterministic read-only view of every review decision field", () => {
    const presentation = presentReviewPack(reviewPack());

    expect(presentation).toEqual({
      artifactType: "portfolio-review-pack",
      reviewId: REVIEW_HASH,
      packHash: PACK_HASH,
      evidenceDate: "2023-11-14",
      decision: "no-decision",
      noDecisionReasons: ["snapshot:005930:stale-price"],
      humanReviewRequired: true,
      provenance: {
        sourceDigests: [SOURCE_HASH],
        configDigests: [CONFIG_HASH],
        planHashes: [PLAN_HASH],
        benchmarkId: "kospi-200",
        paperBookId: "paper-main",
        policyVersion: "limits-v1",
      },
      benchmark: {
        windowStartDate: "2023-10-15",
        windowEndDate: "2023-11-14",
        portfolioReturnPct: null,
        benchmarkReturnPct: null,
      },
      holdings: [
        {
          symbol: "005930",
          market: "kr",
          priceDate: "2023-11-12",
          price: 70_000,
          marketValue: 5_000_000,
          currentWeightPct: 5,
          freshness: "stale",
          decision: "no-decision",
          noDecisionReasons: ["stale-price"],
        },
      ],
      exposure: {
        sectors: [{ name: "technology", weightPct: 5 }],
        themes: [{ name: "semiconductor", weightPct: 5 }],
      },
      checkpoints: [
        {
          symbol: "005930",
          horizonMonths: 12,
          checkpointStatus: "unknown",
          bandState: "unknown",
          decision: "no-decision",
          noDecisionReasons: ["missing-checkpoint-evidence"],
        },
      ],
      recommendations: [
        {
          symbol: "005930",
          direction: "review-thesis",
          currentWeightPct: 5,
          minWeightPct: null,
          maxWeightPct: null,
          requiresTwoKey: false,
          decision: "no-decision",
          noDecisionReasons: ["stale-price"],
        },
      ],
      residualRisks: ["paper-only"],
    });
  });
});
