// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * ScenarioSet — Bull/Base/Bear/Tail cases per position (ENGINE-DESIGN §3.1c).
 *
 * Probabilities are ND-authored but D-validated: exactly 4 distinct cases,
 * probabilities sum to 1, 12mo targets strictly price-ordered
 * tail < bear < base < bull. Construction-time refusal otherwise.
 */
import { z } from "zod";

export const SCENARIO_CASES = ["bull", "base", "bear", "tail"] as const;
export type ScenarioCaseName = (typeof SCENARIO_CASES)[number];

export const scenarioCaseSchema = z.object({
  case: z.enum(SCENARIO_CASES),
  probability: z.number().min(0).max(1),
  price12moTarget: z.number().positive(),
  /** What must be true in this case (falsifiable). */
  thesisCondition: z.string().min(1),
});
export type ScenarioCase = z.infer<typeof scenarioCaseSchema>;

export const scenarioSetSchema = z.array(scenarioCaseSchema).length(4);
export type ScenarioSet = z.infer<typeof scenarioSetSchema>;

const PROBABILITY_SUM_TOLERANCE = 1e-9;

export interface ScenarioViolation {
  rule: "cases" | "probability-sum" | "price-order";
  detail: string;
}

/** D-validation beyond shape. Empty array = valid. */
export function validateScenarioSet(set: ScenarioSet): ScenarioViolation[] {
  const violations: ScenarioViolation[] = [];

  const seen = new Set(set.map((c) => c.case));
  if (seen.size !== SCENARIO_CASES.length) {
    violations.push({ rule: "cases", detail: "each of bull/base/bear/tail must appear exactly once" });
    return violations; // remaining checks assume distinct cases
  }

  const sum = set.reduce((acc, c) => acc + c.probability, 0);
  if (Math.abs(sum - 1) > PROBABILITY_SUM_TOLERANCE) {
    violations.push({ rule: "probability-sum", detail: `probabilities sum to ${sum}, expected 1` });
  }

  const byCase = Object.fromEntries(set.map((c) => [c.case, c])) as Record<ScenarioCaseName, ScenarioCase>;
  const ordered =
    byCase.tail.price12moTarget < byCase.bear.price12moTarget &&
    byCase.bear.price12moTarget < byCase.base.price12moTarget &&
    byCase.base.price12moTarget < byCase.bull.price12moTarget;
  if (!ordered) {
    violations.push({ rule: "price-order", detail: "12mo targets must satisfy tail < bear < base < bull" });
  }

  return violations;
}
