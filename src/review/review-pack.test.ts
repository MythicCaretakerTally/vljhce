// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { Ledger } from "../core/ledger";
import { mintCapability } from "../core/tiers";
import type { PlanReviewResult } from "./plan-review";
import type { HoldingSnapshot, PortfolioSnapshot } from "./portfolio-snapshot";
import {
  assembleReviewPack,
  recordReviewCompletion,
} from "./review-pack";
import { createReviewRegistration } from "./review-registration";
import type { RecommendationCandidate } from "./review-schemas";

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_700_000_000_000;
const SOURCE_HASH = "a".repeat(64);
const CONFIG_HASH = "b".repeat(16);
const PLAN_A = "c".repeat(16);
const PLAN_B = "d".repeat(16);

function holding(symbol: string, planHash: string): HoldingSnapshot {
  return {
    symbol,
    market: "kr",
    priceTs: T0,
    price: 100,
    marketValue: 5_000_000,
    currentWeightPct: 5,
    freshness: "fresh",
    sourceDigest: SOURCE_HASH,
    decision: "recommend",
    noDecisionReasons: [],
    qty: 50_000,
    basisPrice: 90,
    unrealizedReturnPct: 11.11,
    fundamentalEps: 10,
    fundamentalAvailabilityTs: T0 - DAY,
    planHash,
    checkpointStatus: "pending-review",
    sector: "technology",
    themes: ["semiconductor"],
  };
}

function snapshot(decision: PortfolioSnapshot["decision"] = "recommend"): PortfolioSnapshot {
  return {
    asOfTs: T0,
    sourceDigest: SOURCE_HASH,
    paperBookId: "paper-main",
    benchmarkId: "kospi-200",
    benchmarkWindowStartTs: T0 - 30 * DAY,
    decision,
    noDecisionReasons: decision === "recommend" ? [] : ["stale-input"],
    cash: 90_000_000,
    equity: 100_000_000,
    cumulativeFriction: 2_500,
    portfolioReturnPct: 2,
    benchmarkReturnPct: 1,
    excessReturnPct: 1,
    drawdownPct: -1,
    holdings: [holding("B", PLAN_B), holding("A", PLAN_A)],
    sectorExposurePct: { technology: 10 },
    themeExposurePct: { semiconductor: 10 },
  };
}

function planReview(symbol: string, planHash: string): PlanReviewResult {
  return {
    symbol,
    planHash,
    activeHorizonMonths: 12,
    decision: "recommend",
    noDecisionReasons: [],
    rows: [
      {
        symbol,
        planHash,
        horizonMonths: 12,
        checkpointStatus: "met",
        bandState: "wait",
        evidenceRefs: [`filing:${symbol}`],
        decision: "recommend",
        noDecisionReasons: [],
      },
    ],
  };
}

function recommendation(symbol: string): RecommendationCandidate {
  return {
    symbol,
    direction: "maintain",
    currentWeightPct: 5,
    minWeightPct: 5,
    maxWeightPct: 5,
    riskDirection: null,
    requiresTwoKey: false,
    reasons: ["within registered bounds"],
    decision: "recommend",
    noDecisionReasons: [],
  };
}

function registration() {
  return createReviewRegistration({
    registrationId: "monthly-main",
    trigger: { type: "monthly", period: "2026-08" },
    registeredAtTs: T0 - 31 * DAY,
    benchmarkId: "kospi-200",
    paperBookId: "paper-main",
    policyVersion: "limits-v1",
    decisionRule: "checkpoint-policy-headroom-v1",
    earlyStopRule: "data-integrity-or-policy-breach",
    sourceDigests: [SOURCE_HASH],
    configDigests: [CONFIG_HASH],
    planHashes: [PLAN_B, PLAN_A],
  });
}

function packInput() {
  return {
    registration: registration(),
    snapshot: snapshot(),
    planReviews: [planReview("B", PLAN_B), planReview("A", PLAN_A)],
    recommendations: [recommendation("B"), recommendation("A")],
    evidenceRefs: ["source:z", "source:a"],
    dissentRefs: ["dissent:b", "dissent:a"],
    residualRisks: ["paper-only", "insufficient-observation-horizon"],
  };
}

describe("review pack", () => {
  test("assembles stable ordering, canonical hash, and provenance", () => {
    const input = packInput();
    const a = assembleReviewPack(input);
    const b = assembleReviewPack({
      ...input,
      planReviews: [...input.planReviews].reverse(),
      recommendations: [...input.recommendations].reverse(),
      evidenceRefs: [...input.evidenceRefs].reverse(),
      dissentRefs: [...input.dissentRefs].reverse(),
      residualRisks: [...input.residualRisks].reverse(),
    });

    expect(a).toEqual(b);
    expect(a.packHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.holdings.map((row) => row.symbol)).toEqual(["A", "B"]);
    expect(a.recommendations.map((row) => row.symbol)).toEqual(["A", "B"]);
    expect(a).toMatchObject({
      benchmarkId: "kospi-200",
      sourceDigests: [SOURCE_HASH],
      configDigests: [CONFIG_HASH],
      planHashes: [PLAN_A, PLAN_B],
      evidenceRefs: ["filing:A", "filing:B", "source:a", "source:z"],
      dissentRefs: ["dissent:a", "dissent:b"],
    });
  });

  test("preserves explicit no-decision reasons", () => {
    const pack = assembleReviewPack({
      ...packInput(),
      snapshot: snapshot("no-decision"),
    });

    expect(pack.decision).toBe("no-decision");
    expect(pack.noDecisionReasons).toContain("snapshot:stale-input");
  });

  test("records only a T1 review completion event", () => {
    const pack = assembleReviewPack(packInput());
    const audit = new Ledger(
      join(mkdtempSync(join(tmpdir(), "aip-review-pack-")), "ledger.jsonl"),
    );
    const reviewer = mintCapability("review-assembler", "deterministic", "T1");
    recordReviewCompletion(pack, reviewer, audit);

    expect(audit.readAll()).toMatchObject([
      {
        type: "review.completed",
        tier: "T1",
        planHash: null,
        payload: {
          reviewId: pack.reviewId,
          packHash: pack.packHash,
          decision: pack.decision,
        },
      },
    ]);
    expect(
      audit.readAll().some((event) =>
        ["proposal.emitted", "approval.granted", "order.filled"].includes(event.type),
      ),
    ).toBe(false);
  });
});
