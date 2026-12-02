// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * PlanAuthor — the only way a DRAFT becomes a real HorizonPlan.
 *
 * ND drafts; only a HUMAN-owned save creates. The save applies the debate's
 * single sizing channel (disagreementScore → entry-weight cap), runs the
 * full PolicyGate, hash-stamps the canonical plan, and returns a frozen
 * object. Everything else in the system references the planHash.
 */
import { createHash } from "node:crypto";
import type { CapabilityToken } from "../core/tiers";
import { requireCapability } from "../core/tiers";
import type { DraftPlan } from "../debate/schemas";
import type { HorizonPlan } from "../schemas/plan";
import type { Limits } from "../policy/limits";
import { refuseIfViolated, validatePlan } from "../policy/policy-gate";

export interface SavePlanInput {
  draft: DraftPlan;
  symbol: string;
  market: HorizonPlan["market"];
  thesisId: string;
  universeVersion: string;
  entry: { ts: number; price: number };
  disagreementScore: number;
}

export function savePlan(input: SavePlanInput, savedBy: CapabilityToken, limits: Limits): HorizonPlan {
  requireCapability(savedBy, "T3", `save plan for ${input.symbol}`);
  if (savedBy.kind !== "human") {
    throw new Error("plan save refused: only a human-owned save creates a plan");
  }

  // The debate's ONLY sizing channel: wide disagreement buys a smaller entry.
  const cap = input.draft.entryWeightPct * (1 - limits.disagreementWeightK * input.disagreementScore);
  const entryWeightPct = Math.min(input.draft.entryWeightPct, cap);
  if (entryWeightPct <= 0) {
    throw new Error(`plan save refused: disagreement cap drove the entry weight to ${entryWeightPct}`);
  }

  const unhashed: Omit<HorizonPlan, "planHash"> = {
    symbol: input.symbol,
    market: input.market,
    thesisId: input.thesisId,
    universeVersion: input.universeVersion,
    entry: { ts: input.entry.ts, price: input.entry.price, weightPct: entryWeightPct },
    horizons: input.draft.horizons,
    addTranchesMax: input.draft.addTranchesMax,
    maxWeightPct: input.draft.maxWeightPct,
    themeTags: input.draft.themeTags,
    createdBy: "human",
    approvedTs: input.entry.ts,
  };
  const planHash = createHash("sha256").update(JSON.stringify(unhashed)).digest("hex").slice(0, 16);
  const plan: HorizonPlan = Object.freeze({ ...unhashed, planHash });

  refuseIfViolated(validatePlan(plan, limits), `plan for ${input.symbol}`);
  return plan;
}
