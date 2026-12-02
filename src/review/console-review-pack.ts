// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { createHash } from "node:crypto";
import type { Limits } from "../policy/limits";
import type { HorizonPlan } from "../schemas/plan";
import type { PlanReviewResult } from "./plan-review";
import { reviewPlanCheckpoints } from "./plan-review";
import type { HoldingSnapshot, PortfolioSnapshot } from "./portfolio-snapshot";
import { deriveRecommendation } from "./recommendation-engine";
import { assembleReviewPack } from "./review-pack";
import { createReviewRegistration } from "./review-registration";
import type { PortfolioReviewPack } from "./review-schemas";

export interface ConsoleReviewPosition {
  readonly plan: HorizonPlan;
  readonly priceTs: number;
  readonly price: number;
  readonly marketValue: number;
  readonly currentWeightPct: number;
  readonly sector: string;
  readonly themes: readonly string[];
  readonly fundamentalAvailable: boolean;
  readonly dissentRef: string;
}

export interface ConsoleReviewInput {
  readonly asOfTs: number;
  readonly benchmark: {
    readonly id: string;
    readonly windowStartTs: number;
    readonly returnPct: number;
  };
  readonly paperBookId: string;
  readonly paperEquity: number;
  readonly policyVersion: string;
  readonly limits: Limits;
  readonly positions: readonly ConsoleReviewPosition[];
}

function digest(value: object): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function holding(
  position: ConsoleReviewPosition,
  sourceDigest: string,
): HoldingSnapshot {
  const noDecisionReasons = position.fundamentalAvailable
    ? []
    : ["missing-review-fundamentals"];
  return {
    symbol: position.plan.symbol,
    market: position.plan.market,
    priceTs: position.priceTs,
    price: position.price,
    marketValue: position.marketValue,
    currentWeightPct: position.currentWeightPct,
    freshness: "fresh",
    sourceDigest,
    decision: noDecisionReasons.length === 0 ? "recommend" : "no-decision",
    noDecisionReasons,
    qty: position.marketValue / position.price,
    basisPrice: position.plan.entry.price,
    unrealizedReturnPct:
      (position.price / position.plan.entry.price - 1) * 100,
    fundamentalEps: null,
    fundamentalAvailabilityTs: null,
    planHash: position.plan.planHash,
    checkpointStatus: "pending-review",
    sector: position.sector,
    themes: [...position.themes].sort(),
  };
}

function exposure(
  positions: readonly ConsoleReviewPosition[],
  keyOf: (position: ConsoleReviewPosition) => readonly string[],
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const position of positions) {
    for (const key of keyOf(position)) {
      result[key] = (result[key] ?? 0) + position.currentWeightPct;
    }
  }
  return result;
}

function planReview(input: ConsoleReviewInput, position: ConsoleReviewPosition): PlanReviewResult {
  return reviewPlanCheckpoints({
    plan: position.plan,
    asOfTs: input.asOfTs,
    currentReturnPct:
      (position.price / position.plan.entry.price - 1) * 100,
    addsUsed: 0,
    checkpointEvidence: {},
  });
}

export function buildConsoleReviewPack(
  input: ConsoleReviewInput,
): PortfolioReviewPack {
  if (input.positions.length === 0) {
    throw new Error("console review requires at least one registered position");
  }
  const positions = [...input.positions].sort((a, b) =>
    a.plan.symbol.localeCompare(b.plan.symbol),
  );
  const sourceDigest = digest({
    asOfTs: input.asOfTs,
    benchmark: input.benchmark,
    positions,
  });
  const configDigest = digest({
    limits: input.limits,
    policyVersion: input.policyVersion,
    planHashes: positions.map((position) => position.plan.planHash),
  });
  const registration = createReviewRegistration({
    registrationId: `console-monthly-${new Date(input.asOfTs).toISOString().slice(0, 7)}`,
    trigger: {
      type: "monthly",
      period: new Date(input.asOfTs).toISOString().slice(0, 7),
    },
    registeredAtTs: input.asOfTs - 1,
    benchmarkId: input.benchmark.id,
    paperBookId: input.paperBookId,
    policyVersion: input.policyVersion,
    decisionRule: "checkpoint-policy-headroom-v1",
    earlyStopRule: "data-integrity-or-policy-breach",
    sourceDigests: [sourceDigest],
    configDigests: [configDigest],
    planHashes: positions.map((position) => position.plan.planHash),
  });
  const holdings = positions.map((position) => holding(position, sourceDigest));
  const holdingReasons = holdings.flatMap((row) =>
    row.noDecisionReasons.map((reason) => `${row.symbol}:${reason}`),
  );
  const snapshot: PortfolioSnapshot = {
    asOfTs: input.asOfTs,
    sourceDigest,
    paperBookId: input.paperBookId,
    benchmarkId: input.benchmark.id,
    benchmarkWindowStartTs: input.benchmark.windowStartTs,
    decision: "no-decision",
    noDecisionReasons: ["missing-equity-window-start", ...holdingReasons].sort(),
    cash:
      input.paperEquity -
      positions.reduce((sum, position) => sum + position.marketValue, 0),
    equity: input.paperEquity,
    cumulativeFriction: 0,
    portfolioReturnPct: null,
    benchmarkReturnPct: input.benchmark.returnPct,
    excessReturnPct: null,
    drawdownPct: null,
    holdings,
    sectorExposurePct: exposure(positions, (position) => [position.sector]),
    themeExposurePct: exposure(positions, (position) => position.themes),
  };
  const reviewedPositions = positions.map((position) => ({
    position,
    review: planReview(input, position),
  }));
  const recommendations = reviewedPositions.map(({ position, review }) =>
    deriveRecommendation({
      snapshot,
      planReview: review,
      plan: position.plan,
      registration,
      limits: input.limits,
      turnoverUsedPct: 0,
      disagreementWeightCapPct: position.plan.maxWeightPct,
      factorTiltExposurePct: 0,
      configDigest,
      policyVersion: input.policyVersion,
    }),
  );

  return assembleReviewPack({
    registration,
    snapshot,
    planReviews: reviewedPositions.map(({ review }) => review),
    recommendations,
    evidenceRefs: [],
    dissentRefs: positions.map((position) => position.dissentRef),
    residualRisks: [
      "paper-only",
      "manual-human-review",
      "missing-full-paper-equity-window",
    ],
  });
}
