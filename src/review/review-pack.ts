// free signals: https://194-242-56-10.sslip.io/m/gh
import { createHash } from "node:crypto";
import type { Ledger } from "../core/ledger";
import type { CapabilityToken } from "../core/tiers";
import type { PlanReviewResult } from "./plan-review";
import type { HoldingSnapshot, PortfolioSnapshot } from "./portfolio-snapshot";
import { verifyReviewRegistration } from "./review-registration";
import {
  createReviewIdentity,
  holdingReviewSchema,
  portfolioReviewPackSchema,
} from "./review-schemas";
import type {
  HoldingReview,
  PortfolioReviewPack,
  RecommendationCandidate,
  ReviewRegistration,
} from "./review-schemas";

export interface ReviewPackInput {
  registration: ReviewRegistration;
  snapshot: PortfolioSnapshot;
  planReviews: readonly PlanReviewResult[];
  recommendations: readonly RecommendationCandidate[];
  evidenceRefs: readonly string[];
  dissentRefs: readonly string[];
  residualRisks: readonly string[];
}

function holdingReview(holding: HoldingSnapshot): HoldingReview {
  return holdingReviewSchema.parse({
    symbol: holding.symbol,
    market: holding.market,
    priceTs: holding.priceTs,
    price: holding.price,
    marketValue: holding.marketValue,
    currentWeightPct: holding.currentWeightPct,
    freshness: holding.freshness,
    sourceDigest: holding.sourceDigest,
    decision: holding.decision,
    noDecisionReasons: holding.noDecisionReasons,
  });
}

function validateBindings(input: ReviewPackInput, registration: ReviewRegistration): void {
  if (input.snapshot.paperBookId !== registration.paperBookId) {
    throw new Error("review pack paper-book registration mismatch");
  }
  if (input.snapshot.benchmarkId !== registration.benchmarkId) {
    throw new Error("review pack benchmark registration mismatch");
  }
  if (!registration.sourceDigests.includes(input.snapshot.sourceDigest)) {
    throw new Error("review pack source digest is not registered");
  }
  for (const review of input.planReviews) {
    if (!registration.planHashes.includes(review.planHash)) {
      throw new Error(`review pack plan hash is not registered: ${review.planHash}`);
    }
  }
  const reviewedSymbols = new Set(input.planReviews.map((review) => review.symbol));
  for (const recommendation of input.recommendations) {
    if (!reviewedSymbols.has(recommendation.symbol)) {
      throw new Error(`recommendation has no plan review: ${recommendation.symbol}`);
    }
  }
}

function noDecisionReasons(input: ReviewPackInput): string[] {
  const reasons: string[] = [];
  if (input.snapshot.decision === "no-decision") {
    reasons.push(
      ...input.snapshot.noDecisionReasons.map((reason) => `snapshot:${reason}`),
    );
  }
  for (const review of input.planReviews) {
    if (review.decision === "no-decision") {
      reasons.push(
        ...review.noDecisionReasons.map(
          (reason) => `plan:${review.symbol}:${reason}`,
        ),
      );
    }
  }
  for (const recommendation of input.recommendations) {
    if (recommendation.decision === "no-decision") {
      reasons.push(
        ...recommendation.noDecisionReasons.map(
          (reason) => `recommendation:${recommendation.symbol}:${reason}`,
        ),
      );
    }
  }
  return [...new Set(reasons)].sort();
}

export function assembleReviewPack(input: ReviewPackInput): PortfolioReviewPack {
  const registration = verifyReviewRegistration(input.registration);
  validateBindings(input, registration);
  const identity = createReviewIdentity({
    asOfTs: input.snapshot.asOfTs,
    trigger: registration.trigger,
    sourceDigests: registration.sourceDigests,
    configDigests: registration.configDigests,
    planHashes: registration.planHashes,
    benchmarkId: registration.benchmarkId,
    paperBookId: registration.paperBookId,
    policyVersion: registration.policyVersion,
  });
  const reasons = noDecisionReasons(input);
  const strategies = input.planReviews.flatMap((review) => review.rows);
  const evidenceRefs = [
    ...input.evidenceRefs,
    ...strategies.flatMap((strategy) => strategy.evidenceRefs),
  ];
  const canonical = {
    ...identity,
    artifactType: "portfolio-review-pack" as const,
    registrationId: registration.registrationId,
    decision: reasons.length === 0 ? "recommend" as const : "no-decision" as const,
    noDecisionReasons: reasons,
    holdings: input.snapshot.holdings
      .map(holdingReview)
      .sort((a, b) => a.symbol.localeCompare(b.symbol)),
    exposure: {
      sectors: Object.entries(input.snapshot.sectorExposurePct).map(
        ([name, weightPct]) => ({ name, weightPct }),
      ),
      themes: Object.entries(input.snapshot.themeExposurePct).map(
        ([name, weightPct]) => ({ name, weightPct }),
      ),
    },
    strategies: [...strategies].sort(
      (a, b) => a.symbol.localeCompare(b.symbol) || a.horizonMonths - b.horizonMonths,
    ),
    recommendations: [...input.recommendations].sort((a, b) =>
      a.symbol.localeCompare(b.symbol),
    ),
    benchmark: {
      startTs: input.snapshot.benchmarkWindowStartTs,
      endTs: input.snapshot.asOfTs,
      portfolioReturnPct: input.snapshot.portfolioReturnPct,
      benchmarkReturnPct: input.snapshot.benchmarkReturnPct,
    },
    evidenceRefs: [...new Set(evidenceRefs)].sort(),
    dissentRefs: [...new Set(input.dissentRefs)].sort(),
    residualRisks: [...new Set(input.residualRisks)].sort(),
  };
  const packHash = createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
  return portfolioReviewPackSchema.parse({ ...canonical, packHash });
}

export function recordReviewCompletion(
  pack: PortfolioReviewPack,
  token: CapabilityToken,
  ledger: Ledger,
): void {
  ledger.append(token, "review.completed", {
    ts: pack.asOfTs,
    payload: {
      reviewId: pack.reviewId,
      packHash: pack.packHash,
      registrationId: pack.registrationId,
      decision: pack.decision,
      sourceDigests: pack.sourceDigests,
      configDigests: pack.configDigests,
      planHashes: pack.planHashes,
    },
  });
}
