// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { PortfolioReviewPack } from "./review-schemas";

interface PresentationHolding {
  readonly symbol: string;
  readonly market: "kr" | "us" | "coin";
  readonly priceDate: string | null;
  readonly price: number | null;
  readonly marketValue: number | null;
  readonly currentWeightPct: number | null;
  readonly freshness: "fresh" | "stale" | "missing";
  readonly decision: "recommend" | "no-decision";
  readonly noDecisionReasons: readonly string[];
}

interface PresentationCheckpoint {
  readonly symbol: string;
  readonly horizonMonths: 3 | 6 | 12 | 24 | 36;
  readonly checkpointStatus: "met" | "missed" | "unknown";
  readonly bandState: "wait" | "add" | "take" | "stop" | "unknown";
  readonly decision: "recommend" | "no-decision";
  readonly noDecisionReasons: readonly string[];
}

interface PresentationRecommendation {
  readonly symbol: string;
  readonly direction: "maintain" | "reduce" | "review-thesis" | "increase";
  readonly currentWeightPct: number | null;
  readonly minWeightPct: number | null;
  readonly maxWeightPct: number | null;
  readonly requiresTwoKey: boolean;
  readonly decision: "recommend" | "no-decision";
  readonly noDecisionReasons: readonly string[];
}

export interface ReviewPresentation {
  readonly artifactType: "portfolio-review-pack";
  readonly reviewId: string;
  readonly packHash: string;
  readonly evidenceDate: string;
  readonly decision: "recommend" | "no-decision";
  readonly noDecisionReasons: readonly string[];
  readonly humanReviewRequired: true;
  readonly provenance: {
    readonly sourceDigests: readonly string[];
    readonly configDigests: readonly string[];
    readonly planHashes: readonly string[];
    readonly benchmarkId: string;
    readonly paperBookId: string;
    readonly policyVersion: string;
  };
  readonly benchmark: {
    readonly windowStartDate: string;
    readonly windowEndDate: string;
    readonly portfolioReturnPct: number | null;
    readonly benchmarkReturnPct: number | null;
  };
  readonly holdings: readonly PresentationHolding[];
  readonly exposure: PortfolioReviewPack["exposure"];
  readonly checkpoints: readonly PresentationCheckpoint[];
  readonly recommendations: readonly PresentationRecommendation[];
  readonly residualRisks: readonly string[];
}

function dateOf(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

export function presentReviewPack(pack: PortfolioReviewPack): ReviewPresentation {
  return {
    artifactType: pack.artifactType,
    reviewId: pack.reviewId,
    packHash: pack.packHash,
    evidenceDate: dateOf(pack.asOfTs),
    decision: pack.decision,
    noDecisionReasons: pack.noDecisionReasons,
    humanReviewRequired: true,
    provenance: {
      sourceDigests: pack.sourceDigests,
      configDigests: pack.configDigests,
      planHashes: pack.planHashes,
      benchmarkId: pack.benchmarkId,
      paperBookId: pack.paperBookId,
      policyVersion: pack.policyVersion,
    },
    benchmark: {
      windowStartDate: dateOf(pack.benchmark.startTs),
      windowEndDate: dateOf(pack.benchmark.endTs),
      portfolioReturnPct: pack.benchmark.portfolioReturnPct,
      benchmarkReturnPct: pack.benchmark.benchmarkReturnPct,
    },
    holdings: pack.holdings.map((holding) => ({
      symbol: holding.symbol,
      market: holding.market,
      priceDate: holding.priceTs === null ? null : dateOf(holding.priceTs),
      price: holding.price,
      marketValue: holding.marketValue,
      currentWeightPct: holding.currentWeightPct,
      freshness: holding.freshness,
      decision: holding.decision,
      noDecisionReasons: holding.noDecisionReasons,
    })),
    exposure: pack.exposure,
    checkpoints: pack.strategies.map((strategy) => ({
      symbol: strategy.symbol,
      horizonMonths: strategy.horizonMonths,
      checkpointStatus: strategy.checkpointStatus,
      bandState: strategy.bandState,
      decision: strategy.decision,
      noDecisionReasons: strategy.noDecisionReasons,
    })),
    recommendations: pack.recommendations.map((recommendation) => ({
      symbol: recommendation.symbol,
      direction: recommendation.direction,
      currentWeightPct: recommendation.currentWeightPct,
      minWeightPct: recommendation.minWeightPct,
      maxWeightPct: recommendation.maxWeightPct,
      requiresTwoKey: recommendation.requiresTwoKey,
      decision: recommendation.decision,
      noDecisionReasons: recommendation.noDecisionReasons,
    })),
    residualRisks: pack.residualRisks,
  };
}
