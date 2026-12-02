// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * OrderProposer (S6, D, T2) — proposals only from (approved plan × current state).
 *
 * Every proposal carries the plan hash it derives from, the trigger that
 * produced it, the SAME friction the adapter will charge, and an expiry —
 * no standing orders drifting from their context.
 */
import { randomUUID } from "node:crypto";
import type { HorizonPlan, HorizonRow } from "../schemas/plan";
import type { OrderProposal, OrderTrigger } from "../schemas/orders";
import { deriveRiskDirection } from "../schemas/orders";
import type { CostConfig } from "../exec/cost-ruler";
import { frictionFor } from "../exec/cost-ruler";
import type { PaperBook } from "../exec/paper-book";

const DAY = 24 * 60 * 60 * 1000;
export const PROPOSAL_VALIDITY_MS = 3 * DAY;
const MS_PER_MONTH = 30 * DAY;

export interface ProposerContext {
  equity: number;
  /** Monthly risk-increasing turnover already consumed, pct of book value. */
  turnoverUsedPct: number;
  monthlyTurnoverBudgetPct: number;
}

function buildProposal(
  input: {
    plan: HorizonPlan;
    trigger: OrderTrigger;
    side: "buy" | "sell";
    qty: number;
    price: number;
    ts: number;
  },
  costs: CostConfig,
  ctx: ProposerContext,
): OrderProposal {
  const notional = input.qty * input.price;
  const turnoverPct = (notional / ctx.equity) * 100;
  const riskDirection = deriveRiskDirection(input.trigger, input.side);
  return {
    proposalId: randomUUID(),
    ts: input.ts,
    planHash: input.plan.planHash,
    trigger: input.trigger,
    riskDirection,
    side: input.side,
    symbol: input.plan.symbol,
    qty: input.qty,
    expectedFrictionKrw: frictionFor(costs, input.plan.market, notional),
    budgetAfterPct:
      riskDirection === "increase"
        ? ctx.monthlyTurnoverBudgetPct - ctx.turnoverUsedPct - turnoverPct
        : ctx.monthlyTurnoverBudgetPct - ctx.turnoverUsedPct,
    expiresTs: input.ts + PROPOSAL_VALIDITY_MS,
  };
}

/** Entry proposal for an approved, not-yet-entered plan. */
export function proposeEntry(plan: HorizonPlan, price: number, ts: number, costs: CostConfig, ctx: ProposerContext): OrderProposal {
  const qty = ((plan.entry.weightPct / 100) * ctx.equity) / price;
  return buildProposal({ plan, trigger: "entry", side: "buy", qty, price, ts }, costs, ctx);
}

/** The horizon row governing `ts`: the smallest horizon not yet passed (36mo after that). */
export function activeRow(plan: HorizonPlan, ts: number): HorizonRow {
  const elapsedMonths = (ts - plan.entry.ts) / MS_PER_MONTH;
  const rows = [...plan.horizons].sort((a, b) => a.months - b.months);
  return rows.find((r) => elapsedMonths <= r.months) ?? rows[rows.length - 1]!;
}

/**
 * Band classification on (return-vs-basis, governing row) — shared by the
 * proposer (to size an order) and the MonitorDaemon (to emit a draft notice).
 * Gap policy: a return below the stop band IS the stop band — a gap fires the
 * stop at the next tradable price, there is no "too far below" branch.
 * Any interval not claimed by another band is WAIT (null).
 */
export function classifyBand(
  row: HorizonRow,
  retVsBasisPct: number,
  addsUsed: number,
  addTranchesMax: number,
): "stop" | "add" | "take" | null {
  if (retVsBasisPct <= row.stopLossPct) return "stop";
  if (row.addBelowPct !== null && retVsBasisPct <= row.addBelowPct && addsUsed < addTranchesMax) return "add";
  if (row.takeProfitPct !== null && retVsBasisPct >= row.takeProfitPct) return "take";
  return null;
}

/** Band scan for a LIVE position: returns the triggered proposal or null (WAIT). */
export function proposeFromBands(
  plan: HorizonPlan,
  book: PaperBook,
  price: number,
  ts: number,
  costs: CostConfig,
  ctx: ProposerContext,
  addsUsed: number,
): OrderProposal | null {
  const position = book.position(plan.symbol);
  if (!position) return null;
  const ret = book.returnVsBasisPct(plan.symbol, price);
  if (ret === null) return null;
  const row = activeRow(plan, ts);

  switch (classifyBand(row, ret, addsUsed, plan.addTranchesMax)) {
    case "stop":
      return buildProposal({ plan, trigger: "stop", side: "sell", qty: position.qty, price, ts }, costs, ctx);
    case "add": {
      const qty = ((plan.entry.weightPct / 100) * ctx.equity) / price; // one entry-sized tranche
      return buildProposal({ plan, trigger: "add", side: "buy", qty, price, ts }, costs, ctx);
    }
    case "take":
      return buildProposal({ plan, trigger: "take", side: "sell", qty: position.qty * row.takeFraction, price, ts }, costs, ctx);
    case null:
      return null;
  }
}
