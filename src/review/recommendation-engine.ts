// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { limitsSchema } from "../policy/limits";
import type { Limits } from "../policy/limits";
import { horizonPlanSchema } from "../schemas/plan";
import type { HorizonPlan } from "../schemas/plan";
import type { PlanReviewResult } from "./plan-review";
import type { PortfolioSnapshot } from "./portfolio-snapshot";
import { verifyReviewRegistration } from "./review-registration";
import { recommendationCandidateSchema } from "./review-schemas";
import type {
  RecommendationCandidate,
  ReviewRegistration,
} from "./review-schemas";

export interface RecommendationInput {
  snapshot: PortfolioSnapshot;
  planReview: PlanReviewResult;
  plan: HorizonPlan;
  registration: ReviewRegistration;
  limits: Limits;
  turnoverUsedPct: number;
  disagreementWeightCapPct: number;
  factorTiltExposurePct: number;
  configDigest: string;
  policyVersion: string;
}

function noDecision(
  symbol: string,
  currentWeightPct: number | null,
  reasons: string[],
): RecommendationCandidate {
  return recommendationCandidateSchema.parse({
    symbol,
    direction: "review-thesis",
    currentWeightPct,
    minWeightPct: null,
    maxWeightPct: null,
    riskDirection: null,
    requiresTwoKey: false,
    reasons: ["insufficient deterministic evidence"],
    decision: "no-decision",
    noDecisionReasons: [...new Set(reasons)].sort(),
  });
}

function increaseCap(input: RecommendationInput, currentWeightPct: number): number {
  const holding = input.snapshot.holdings.find(
    (candidate) => candidate.symbol === input.plan.symbol,
  );
  if (!holding) return currentWeightPct;
  const sectorExposure = input.snapshot.sectorExposurePct[holding.sector] ?? 0;
  const sectorCap =
    currentWeightPct + Math.max(0, input.limits.perSectorCapPct - sectorExposure);
  const themeCaps = holding.themes.map((theme) => {
    const exposure = input.snapshot.themeExposurePct[theme] ?? 0;
    return currentWeightPct + Math.max(0, input.limits.perThemeCapPct - exposure);
  });
  const turnoverCap =
    currentWeightPct +
    Math.max(0, input.limits.monthlyTurnoverBudgetPct - input.turnoverUsedPct);
  const factorCap =
    currentWeightPct +
    Math.max(0, input.limits.factorTiltCapPct - input.factorTiltExposurePct);
  return Math.min(
    input.plan.maxWeightPct,
    input.limits.perNameCapPct,
    input.disagreementWeightCapPct,
    sectorCap,
    turnoverCap,
    factorCap,
    ...themeCaps,
  );
}

function provenanceFailures(input: RecommendationInput): string[] {
  const failures: string[] = [];
  const registration = verifyReviewRegistration(input.registration);
  if (input.snapshot.paperBookId !== registration.paperBookId) {
    failures.push("paper-book-registration-mismatch");
  }
  if (input.snapshot.benchmarkId !== registration.benchmarkId) {
    failures.push("benchmark-registration-mismatch");
  }
  if (!registration.sourceDigests.includes(input.snapshot.sourceDigest)) {
    failures.push("source-digest-unregistered");
  }
  if (!registration.configDigests.includes(input.configDigest)) {
    failures.push("config-digest-unregistered");
  }
  if (!registration.planHashes.includes(input.plan.planHash)) {
    failures.push("plan-hash-unregistered");
  }
  if (registration.policyVersion !== input.policyVersion) {
    failures.push("policy-version-mismatch");
  }
  return failures;
}

export function deriveRecommendation(input: RecommendationInput): RecommendationCandidate {
  const limits = limitsSchema.parse(input.limits);
  const plan = horizonPlanSchema.parse(input.plan);
  if (input.turnoverUsedPct < 0 || input.disagreementWeightCapPct <= 0) {
    throw new Error("recommendation bounds must be positive and non-negative");
  }
  const holding = input.snapshot.holdings.find(
    (candidate) => candidate.symbol === plan.symbol,
  );
  const activeStrategy = input.planReview.rows.find(
    (row) => row.horizonMonths === input.planReview.activeHorizonMonths,
  );
  const reasons = provenanceFailures(input);
  if (input.snapshot.decision === "no-decision") {
    reasons.push(...input.snapshot.noDecisionReasons);
  }
  if (!holding) reasons.push("holding-missing");
  if (holding?.decision === "no-decision") {
    reasons.push(...holding.noDecisionReasons);
  }
  if (input.planReview.decision === "no-decision") {
    reasons.push(...input.planReview.noDecisionReasons);
  }
  if (!activeStrategy) reasons.push("active-strategy-missing");
  if (activeStrategy?.decision === "no-decision") {
    reasons.push(...activeStrategy.noDecisionReasons);
  }
  if (input.planReview.planHash !== plan.planHash || holding?.planHash !== plan.planHash) {
    reasons.push("plan-binding-mismatch");
  }
  const currentWeightPct = holding?.currentWeightPct ?? null;
  const equity = input.snapshot.equity;
  if (currentWeightPct === null || equity === null) {
    reasons.push("position-size-unavailable");
  }
  if (reasons.length > 0 || currentWeightPct === null || equity === null || !activeStrategy) {
    return noDecision(plan.symbol, currentWeightPct, reasons);
  }

  if (activeStrategy.bandState === "stop" || activeStrategy.bandState === "take") {
    return recommendationCandidateSchema.parse({
      symbol: plan.symbol,
      direction: "reduce",
      currentWeightPct,
      minWeightPct: 0,
      maxWeightPct: currentWeightPct,
      riskDirection: "reduce",
      requiresTwoKey: false,
      reasons: [`active band: ${activeStrategy.bandState}`],
      decision: "recommend",
      noDecisionReasons: [],
    });
  }
  if (activeStrategy.checkpointStatus === "missed") {
    return recommendationCandidateSchema.parse({
      symbol: plan.symbol,
      direction: "review-thesis",
      currentWeightPct,
      minWeightPct: currentWeightPct,
      maxWeightPct: currentWeightPct,
      riskDirection: null,
      requiresTwoKey: false,
      reasons: ["active checkpoint missed"],
      decision: "recommend",
      noDecisionReasons: [],
    });
  }
  if (activeStrategy.bandState === "add") {
    const maxWeightPct = increaseCap({ ...input, limits, plan }, currentWeightPct);
    if (maxWeightPct > currentWeightPct) {
      const increaseNotional =
        ((maxWeightPct - currentWeightPct) / 100) * equity;
      return recommendationCandidateSchema.parse({
        symbol: plan.symbol,
        direction: "increase",
        currentWeightPct,
        minWeightPct: currentWeightPct,
        maxWeightPct,
        riskDirection: "increase",
        requiresTwoKey: increaseNotional > limits.twoKeyThresholdKrw,
        reasons: ["active add band with registered policy headroom"],
        decision: "recommend",
        noDecisionReasons: [],
      });
    }
  }
  return recommendationCandidateSchema.parse({
    symbol: plan.symbol,
    direction: "maintain",
    currentWeightPct,
    minWeightPct: currentWeightPct,
    maxWeightPct: currentWeightPct,
    riskDirection: null,
    requiresTwoKey: false,
    reasons: [
      activeStrategy.bandState === "add"
        ? "increase blocked by policy headroom"
        : "active evidence remains within plan bounds",
    ],
    decision: "recommend",
    noDecisionReasons: [],
  });
}
