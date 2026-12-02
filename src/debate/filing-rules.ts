// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Filing validation (S4) — the runner refuses a filing that violates the
 * binding contracts. These are the vibe-investing data-integrity rules made
 * mechanical: untagged/unsourced numbers cannot enter the record.
 */
import type { Violation } from "../policy/policy-gate";
import { validateScenarioSet } from "../schemas/scenario";
import type { Filing, Synthesis } from "./schemas";

export function validateFiling(filing: Filing): Violation[] {
  const violations: Violation[] = [];

  if (filing.stance === "propose" && filing.draftPlan === null) {
    violations.push({ rule: "draft-required", detail: "stance=propose requires a draft plan" });
  }
  if (filing.stance === "pass" && filing.draftPlan !== null) {
    violations.push({ rule: "no-draft-on-pass", detail: "stance=pass must not carry a draft plan" });
  }

  // [Actual] without a source ref is refused at filing.
  const sourcedClaims = new Set(filing.sources.map((s) => s.claim));
  for (const [claim, tag] of Object.entries(filing.numberTags)) {
    if (tag === "actual" && !sourcedClaims.has(claim)) {
      violations.push({ rule: "actual-needs-source", detail: `[Actual] claim "${claim}" has no source ref` });
    }
  }

  for (const v of validateScenarioSet(filing.scenarios)) {
    violations.push({ rule: `scenario-${v.rule}`, detail: v.detail });
  }

  return violations;
}

/**
 * Synthesis validation: a propose decision must address EVERY Bear falsifier
 * (thesis.falsifier + keyRisks) by name with non-empty evidence — silence is
 * not a rebuttal.
 */
export function validateSynthesis(synthesis: Synthesis, bearFalsifiers: string[]): Violation[] {
  const violations: Violation[] = [];

  if (synthesis.decision === "propose") {
    if (synthesis.synthesizedDraft === null) {
      violations.push({ rule: "draft-required", detail: "decision=propose requires a synthesized draft" });
    }
    for (const falsifier of bearFalsifiers) {
      const evidence = synthesis.addressedFalsifiers[falsifier];
      if (!evidence || evidence.trim().length === 0) {
        violations.push({ rule: "unaddressed-falsifier", detail: `Bear falsifier not addressed: "${falsifier}"` });
      }
    }
  }
  if (synthesis.decision === "pass" && synthesis.synthesizedDraft !== null) {
    violations.push({ rule: "no-draft-on-pass", detail: "decision=pass must not carry a draft" });
  }

  return violations;
}
