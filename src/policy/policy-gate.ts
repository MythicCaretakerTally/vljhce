// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * PolicyGate (ENGINE-DESIGN §3.1, §5) — one module owns every hard bound.
 *
 * Every function returns a list of violations; empty = legal. Enforcement
 * points call `refuseIfViolated` so a violation is a construction-time
 * refusal, never a warning. Limits fail closed: the gate cannot exist
 * without a loaded Limits object.
 */
import type { HorizonPlan, HorizonRow } from "../schemas/plan";
import { hasAllHorizons } from "../schemas/plan";
import { deriveRiskDirection, TWO_KEY_MIN_GAP_MS } from "../schemas/orders";
import type { ApprovalToken, OrderProposal } from "../schemas/orders";
import type { Limits } from "./limits";

export interface Violation {
  rule: string;
  detail: string;
}

export function refuseIfViolated(violations: Violation[], what: string): void {
  if (violations.length > 0) {
    const lines = violations.map((v) => `[${v.rule}] ${v.detail}`).join("; ");
    throw new Error(`PolicyGate refused ${what}: ${lines}`);
  }
}

// ── Plan legality ─────────────────────────────────────────────────────────────

function rowBandViolations(row: HorizonRow): Violation[] {
  const violations: Violation[] = [];
  const [waitLo, waitHi] = row.waitBand;
  if (waitLo > waitHi) {
    violations.push({ rule: "band-order", detail: `${row.months}mo waitBand inverted (${waitLo} > ${waitHi})` });
  }
  if (row.addBelowPct !== null && row.addBelowPct <= row.stopLossPct) {
    violations.push({
      rule: "add-above-stop",
      detail: `${row.months}mo add level ${row.addBelowPct} sits at/below stop ${row.stopLossPct}`,
    });
  }
  if (row.addBelowPct !== null && row.addBelowPct > waitLo) {
    violations.push({
      rule: "band-order",
      detail: `${row.months}mo add level ${row.addBelowPct} overlaps the wait band [${waitLo}, ${waitHi}]`,
    });
  }
  if (row.takeProfitPct !== null && row.takeProfitPct < waitHi) {
    violations.push({
      rule: "band-order",
      detail: `${row.months}mo take level ${row.takeProfitPct} overlaps the wait band [${waitLo}, ${waitHi}]`,
    });
  }
  return violations;
}

export function validatePlan(plan: HorizonPlan, limits: Limits): Violation[] {
  const violations: Violation[] = [];

  if (!hasAllHorizons(plan)) {
    violations.push({ rule: "horizons", detail: "plan must cover exactly 3/6/12/24/36 months" });
    return violations; // remaining checks assume the 5 canonical rows
  }

  const rows = [...plan.horizons].sort((a, b) => a.months - b.months);
  for (const row of rows) violations.push(...rowBandViolations(row));

  // Cross-horizon consistency: a later stop may not be looser than an earlier one.
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1]!;
    const cur = rows[i]!;
    if (cur.stopLossPct < prev.stopLossPct) {
      violations.push({
        rule: "stop-monotone-across-horizons",
        detail: `${cur.months}mo stop ${cur.stopLossPct} is looser than ${prev.months}mo stop ${prev.stopLossPct}`,
      });
    }
  }

  // Weight math: entry + all tranches must fit under the plan cap, plan cap under the global cap.
  if (plan.addTranchesMax > limits.addTranchesMax) {
    violations.push({
      rule: "add-tranches",
      detail: `addTranchesMax ${plan.addTranchesMax} exceeds policy max ${limits.addTranchesMax}`,
    });
  }
  const maxAfterAdds = plan.entry.weightPct * (1 + plan.addTranchesMax);
  if (maxAfterAdds > plan.maxWeightPct) {
    violations.push({
      rule: "weight-math",
      detail: `entry ${plan.entry.weightPct}% × (1+${plan.addTranchesMax} tranches) = ${maxAfterAdds}% exceeds plan cap ${plan.maxWeightPct}%`,
    });
  }
  if (plan.maxWeightPct > limits.perNameCapPct) {
    violations.push({
      rule: "per-name-cap",
      detail: `plan cap ${plan.maxWeightPct}% exceeds global per-name cap ${limits.perNameCapPct}%`,
    });
  }

  // Dead-money rule: the 36mo row must resolve — a take level or an explicit terminal review.
  const terminal = rows[rows.length - 1]!;
  if (terminal.takeProfitPct === null && terminal.terminalReview !== true) {
    violations.push({
      rule: "dead-money",
      detail: "36mo row must set takeProfitPct or terminalReview: true",
    });
  }

  return violations;
}

// ── Plan revision legality ────────────────────────────────────────────────────

export interface RevisionContext {
  /** True only when a fundamental thesisCheckpoint was upgraded on realized data. */
  checkpointUpgraded: boolean;
}

export function validateRevision(prev: HorizonPlan, next: HorizonPlan, ctx: RevisionContext): Violation[] {
  const violations: Violation[] = [];
  const prevRows = new Map(prev.horizons.map((r) => [r.months, r]));

  for (const row of next.horizons) {
    const before = prevRows.get(row.months);
    if (!before) continue; // hasAllHorizons is validatePlan's job
    if (row.stopLossPct < before.stopLossPct) {
      violations.push({
        rule: "stop-monotone",
        detail: `${row.months}mo stop loosened ${before.stopLossPct} → ${row.stopLossPct}; stops only tighten`,
      });
    }
    const takeRaised =
      row.takeProfitPct !== null && before.takeProfitPct !== null && row.takeProfitPct > before.takeProfitPct;
    if (takeRaised && !ctx.checkpointUpgraded) {
      violations.push({
        rule: "take-needs-fundamentals",
        detail: `${row.months}mo take raised ${before.takeProfitPct} → ${row.takeProfitPct} without a checkpoint upgrade (price-only raises are refused)`,
      });
    }
  }
  return violations;
}

// ── Entry context (cooldown + concentration) ─────────────────────────────────

export interface EntryContext {
  nowTs: number;
  /** ts of the most recent STOP execution on this symbol, if any. */
  lastStopExecutionTs: number | null;
  /** True when the fresh DebateRecord shows BOTH chairs proposing entry. */
  bothChairsPropose: boolean;
  /** Current book exposure (pct of book value) that this entry would join. */
  exposure: { sectorPct: number; factorTiltPct: number; themePctByTag: Record<string, number> };
}

const MS_PER_MONTH = 30 * 24 * 60 * 60 * 1000;

export function validateEntry(plan: HorizonPlan, ctx: EntryContext, limits: Limits): Violation[] {
  const violations: Violation[] = [];

  if (ctx.lastStopExecutionTs !== null) {
    const cooldownEndsTs = ctx.lastStopExecutionTs + limits.reentryCooldownMonths * MS_PER_MONTH;
    if (ctx.nowTs < cooldownEndsTs && !ctx.bothChairsPropose) {
      violations.push({
        rule: "reentry-cooldown",
        detail: `symbol stopped within ${limits.reentryCooldownMonths}mo; re-entry needs BOTH chairs proposing`,
      });
    }
  }

  const w = plan.entry.weightPct;
  if (ctx.exposure.sectorPct + w > limits.perSectorCapPct) {
    violations.push({
      rule: "sector-cap",
      detail: `sector would reach ${ctx.exposure.sectorPct + w}% > cap ${limits.perSectorCapPct}%`,
    });
  }
  if (ctx.exposure.factorTiltPct + w > limits.factorTiltCapPct) {
    violations.push({
      rule: "factor-tilt-cap",
      detail: `factor tilt would reach ${ctx.exposure.factorTiltPct + w}% > cap ${limits.factorTiltCapPct}%`,
    });
  }
  for (const tag of plan.themeTags) {
    const current = ctx.exposure.themePctByTag[tag] ?? 0;
    if (current + w > limits.perThemeCapPct) {
      violations.push({
        rule: "theme-cap",
        detail: `theme "${tag}" would reach ${current + w}% > cap ${limits.perThemeCapPct}%`,
      });
    }
  }
  return violations;
}

// ── Proposal + approval legality ─────────────────────────────────────────────

export interface ProposalContext {
  /** Monthly risk-increasing turnover already consumed, pct of book value. */
  turnoverUsedPct: number;
  /** This proposal's turnover, pct of book value. */
  proposalTurnoverPct: number;
  /** True when inside the [-daysBefore, +daysAfter] window around a scheduled earnings date. */
  inEarningsBlackout: boolean;
}

export function validateProposal(proposal: OrderProposal, ctx: ProposalContext, limits: Limits): Violation[] {
  const violations: Violation[] = [];

  const derived = deriveRiskDirection(proposal.trigger, proposal.side);
  if (proposal.riskDirection !== derived) {
    violations.push({
      rule: "risk-direction",
      detail: `riskDirection "${proposal.riskDirection}" does not match trigger "${proposal.trigger}"/${proposal.side} (derived: "${derived}")`,
    });
  }

  // Budget and blackout bind risk-INCREASING proposals only — exits are never delayed.
  if (derived === "increase") {
    if (ctx.turnoverUsedPct + ctx.proposalTurnoverPct > limits.monthlyTurnoverBudgetPct) {
      violations.push({
        rule: "order-budget",
        detail: `turnover would reach ${ctx.turnoverUsedPct + ctx.proposalTurnoverPct}% > monthly budget ${limits.monthlyTurnoverBudgetPct}%`,
      });
    }
    if (proposal.trigger === "add" && ctx.inEarningsBlackout) {
      violations.push({ rule: "earnings-blackout", detail: "ADD proposals are refused around a scheduled earnings date" });
    }
  }
  return violations;
}

export function validateApproval(
  proposal: OrderProposal,
  token: ApprovalToken,
  notionalKrw: number,
  limits: Limits,
): Violation[] {
  const violations: Violation[] = [];
  if (token.proposalId !== proposal.proposalId) {
    violations.push({ rule: "token-binding", detail: "approval token is bound to a different proposal" });
  }
  if (token.approvedTs > proposal.expiresTs) {
    violations.push({ rule: "proposal-expired", detail: "proposal expired before approval" });
  }

  const derived = deriveRiskDirection(proposal.trigger, proposal.side);
  if (proposal.riskDirection !== derived) {
    violations.push({
      rule: "risk-direction",
      detail: `riskDirection "${proposal.riskDirection}" does not match trigger "${proposal.trigger}"/${proposal.side} (derived: "${derived}")`,
    });
  }

  const needsTwoKeys = derived === "increase" && notionalKrw > limits.twoKeyThresholdKrw;
  if (needsTwoKeys) {
    if (token.secondKeyTs === null) {
      violations.push({
        rule: "two-key",
        detail: `risk-increasing notional ₩${notionalKrw} exceeds ₩${limits.twoKeyThresholdKrw}; second key required`,
      });
    } else if (token.secondKeyTs - token.approvedTs < TWO_KEY_MIN_GAP_MS) {
      violations.push({ rule: "two-key-gap", detail: "second key must come ≥24h after the first" });
    }
  }
  return violations;
}
