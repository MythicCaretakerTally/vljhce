import { activeRow, classifyBand } from "../orders/order-proposer";
import { HORIZON_MONTHS, horizonPlanSchema } from "../schemas/plan";
import type { HorizonMonths, HorizonPlan, HorizonRow } from "../schemas/plan";
import { strategyReviewSchema } from "./review-schemas";
import type { StrategyReview } from "./review-schemas";

const DAY = 24 * 60 * 60 * 1000;
const MS_PER_MONTH = 30 * DAY;

export interface CheckpointEvidence {
  status: "met" | "missed";
  evidenceRef: string;
}

export interface PlanReviewInput {
  plan: HorizonPlan;
  previousPlan?: HorizonPlan;
  asOfTs: number;
  currentReturnPct: number | null;
  addsUsed: number;
  checkpointEvidence: Partial<Record<HorizonMonths, CheckpointEvidence>>;
}

export interface PlanReviewResult {
  symbol: string;
  planHash: string;
  activeHorizonMonths: HorizonMonths;
  decision: "recommend" | "no-decision";
  noDecisionReasons: string[];
  rows: StrategyReview[];
}

function bandFor(
  row: HorizonRow,
  currentReturnPct: number | null,
  addsUsed: number,
  maxAdds: number,
): StrategyReview["bandState"] {
  if (currentReturnPct === null) return "unknown";
  return classifyBand(row, currentReturnPct, addsUsed, maxAdds) ?? "wait";
}

function loosenedStops(
  previousPlan: HorizonPlan | undefined,
  plan: HorizonPlan,
): Set<HorizonMonths> {
  const loosened = new Set<HorizonMonths>();
  if (!previousPlan) return loosened;
  if (previousPlan.symbol !== plan.symbol || previousPlan.market !== plan.market) {
    return new Set(HORIZON_MONTHS);
  }
  for (const row of plan.horizons) {
    const previous = previousPlan.horizons.find(
      (candidate) => candidate.months === row.months,
    );
    if (!previous || row.stopLossPct < previous.stopLossPct) {
      loosened.add(row.months);
    }
  }
  return loosened;
}

export function reviewPlanCheckpoints(input: PlanReviewInput): PlanReviewResult {
  const plan = horizonPlanSchema.parse(input.plan);
  const previousPlan = input.previousPlan
    ? horizonPlanSchema.parse(input.previousPlan)
    : undefined;
  if (!Number.isInteger(input.addsUsed) || input.addsUsed < 0) {
    throw new Error("addsUsed must be a non-negative integer");
  }

  const overallReasons: string[] = [];
  if (input.asOfTs < plan.entry.ts) overallReasons.push("review-before-plan-entry");
  if (input.currentReturnPct === null) {
    overallReasons.push("current-return-unavailable");
  }
  const loosened = loosenedStops(previousPlan, plan);
  for (const months of loosened) {
    overallReasons.push(`stop-loosened:${months}`);
  }

  const rows = [...plan.horizons]
    .sort((a, b) => a.months - b.months)
    .map((row): StrategyReview => {
      const dueTs = plan.entry.ts + row.months * MS_PER_MONTH;
      const due = input.asOfTs >= dueTs;
      const evidence = input.checkpointEvidence[row.months];
      const rowReasons: string[] = [];
      if (due && !evidence) {
        rowReasons.push("missing-checkpoint-evidence");
        overallReasons.push(`missing-checkpoint-evidence:${row.months}`);
      }
      if (loosened.has(row.months)) rowReasons.push("stop-loosened");
      if (input.currentReturnPct === null) {
        rowReasons.push("current-return-unavailable");
      }
      return strategyReviewSchema.parse({
        symbol: plan.symbol,
        planHash: plan.planHash,
        horizonMonths: row.months,
        checkpointStatus: evidence?.status ?? "unknown",
        bandState: bandFor(
          row,
          input.currentReturnPct,
          input.addsUsed,
          plan.addTranchesMax,
        ),
        evidenceRefs: evidence ? [evidence.evidenceRef] : [],
        decision: rowReasons.length === 0 ? "recommend" : "no-decision",
        noDecisionReasons: rowReasons,
      });
    });

  return {
    symbol: plan.symbol,
    planHash: plan.planHash,
    activeHorizonMonths: activeRow(plan, input.asOfTs).months,
    decision: overallReasons.length === 0 ? "recommend" : "no-decision",
    noDecisionReasons: [...new Set(overallReasons)].sort(),
    rows,
  };
}
