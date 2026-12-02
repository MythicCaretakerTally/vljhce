// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import type { HorizonPlan, HorizonRow } from "../schemas/plan";
import type { ApprovalToken, OrderProposal } from "../schemas/orders";
import type { Limits } from "./limits";
import {
  refuseIfViolated,
  validateApproval,
  validateEntry,
  validatePlan,
  validateProposal,
  validateRevision,
} from "./policy-gate";

const LIMITS: Limits = {
  perNameCapPct: 8,
  perSectorCapPct: 25,
  perThemeCapPct: 30,
  factorTiltCapPct: 50,
  addTranchesMax: 3,
  monthlyTurnoverBudgetPct: 10,
  twoKeyThresholdKrw: 5_000_000,
  reentryCooldownMonths: 6,
  disagreementWeightK: 0.8,
  earningsBlackout: { daysBefore: 5, daysAfter: 2 },
};

const T0 = 1_700_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

function row(months: HorizonRow["months"], overrides: Partial<HorizonRow> = {}): HorizonRow {
  return {
    months,
    stopLossPct: -20,
    addBelowPct: -10,
    waitBand: [-10, 15],
    takeProfitPct: 25,
    takeFraction: 0.5,
    thesisCheckpoint: "revenue grows ≥ 10% yoy",
    ...overrides,
  };
}

function plan(overrides: Partial<HorizonPlan> = {}): HorizonPlan {
  return {
    symbol: "005930",
    market: "kr",
    planHash: "abc123",
    thesisId: "thesis-1",
    universeVersion: "u-2026-08",
    entry: { ts: T0, price: 70_000, weightPct: 2 },
    horizons: [row(3), row(6), row(12), row(24), row(36)],
    addTranchesMax: 2,
    maxWeightPct: 6,
    themeTags: ["semis"],
    createdBy: "human",
    approvedTs: null,
    ...overrides,
  };
}

describe("validatePlan", () => {
  test("a well-formed plan passes", () => {
    expect(validatePlan(plan(), LIMITS)).toEqual([]);
  });

  test("refuses a missing horizon", () => {
    const bad = plan({ horizons: [row(3), row(3), row(12), row(24), row(36)] });
    expect(validatePlan(bad, LIMITS).map((v) => v.rule)).toContain("horizons");
  });

  test("refuses add at/below stop", () => {
    const bad = plan({ horizons: [row(3, { addBelowPct: -20 }), row(6), row(12), row(24), row(36)] });
    expect(validatePlan(bad, LIMITS).map((v) => v.rule)).toContain("add-above-stop");
  });

  test("refuses band-order violations (take inside wait band)", () => {
    const bad = plan({ horizons: [row(3, { takeProfitPct: 10 }), row(6), row(12), row(24), row(36)] });
    expect(validatePlan(bad, LIMITS).map((v) => v.rule)).toContain("band-order");
  });

  test("refuses a later stop looser than an earlier one", () => {
    const bad = plan({ horizons: [row(3, { stopLossPct: -15, addBelowPct: -10 }), row(6, { stopLossPct: -25 }), row(12), row(24), row(36)] });
    expect(validatePlan(bad, LIMITS).map((v) => v.rule)).toContain("stop-monotone-across-horizons");
  });

  test("refuses weight math that overflows the plan cap", () => {
    const bad = plan({ entry: { ts: T0, price: 70_000, weightPct: 3 }, addTranchesMax: 2, maxWeightPct: 6 });
    expect(validatePlan(bad, LIMITS).map((v) => v.rule)).toContain("weight-math");
  });

  test("refuses a plan cap above the global per-name cap", () => {
    const bad = plan({ maxWeightPct: 12, entry: { ts: T0, price: 70_000, weightPct: 2 }, addTranchesMax: 3 });
    expect(validatePlan(bad, LIMITS).map((v) => v.rule)).toContain("per-name-cap");
  });

  test("refuses tranches above the policy max", () => {
    const bad = plan({ addTranchesMax: 5, maxWeightPct: 8, entry: { ts: T0, price: 70_000, weightPct: 1 } });
    expect(validatePlan(bad, LIMITS).map((v) => v.rule)).toContain("add-tranches");
  });

  test("dead-money rule: 36mo must take or terminal-review", () => {
    const bad = plan({ horizons: [row(3), row(6), row(12), row(24), row(36, { takeProfitPct: null })] });
    expect(validatePlan(bad, LIMITS).map((v) => v.rule)).toContain("dead-money");
    const ok = plan({ horizons: [row(3), row(6), row(12), row(24), row(36, { takeProfitPct: null, terminalReview: true })] });
    expect(validatePlan(ok, LIMITS)).toEqual([]);
  });
});

describe("validateRevision", () => {
  test("stop may tighten, never loosen", () => {
    const prev = plan();
    const tightened = plan({ horizons: [row(3, { stopLossPct: -15, addBelowPct: -10 }), row(6, { stopLossPct: -15 }), row(12), row(24), row(36)] });
    expect(validateRevision(prev, tightened, { checkpointUpgraded: false })).toEqual([]);

    const loosened = plan({ horizons: [row(3, { stopLossPct: -30 }), row(6), row(12), row(24), row(36)] });
    expect(validateRevision(prev, loosened, { checkpointUpgraded: false }).map((v) => v.rule)).toContain("stop-monotone");
  });

  test("take raise needs a fundamental checkpoint upgrade", () => {
    const prev = plan();
    const raised = plan({ horizons: [row(3, { takeProfitPct: 40 }), row(6), row(12), row(24), row(36)] });
    expect(validateRevision(prev, raised, { checkpointUpgraded: false }).map((v) => v.rule)).toContain(
      "take-needs-fundamentals",
    );
    expect(validateRevision(prev, raised, { checkpointUpgraded: true })).toEqual([]);
  });
});

describe("validateEntry", () => {
  const baseCtx = {
    nowTs: T0,
    lastStopExecutionTs: null,
    bothChairsPropose: false,
    exposure: { sectorPct: 0, factorTiltPct: 0, themePctByTag: {} },
  };

  test("clean entry passes", () => {
    expect(validateEntry(plan(), baseCtx, LIMITS)).toEqual([]);
  });

  test("re-entry inside cooldown is refused unless both chairs propose", () => {
    const ctx = { ...baseCtx, lastStopExecutionTs: T0 - 30 * DAY };
    expect(validateEntry(plan(), ctx, LIMITS).map((v) => v.rule)).toContain("reentry-cooldown");
    expect(validateEntry(plan(), { ...ctx, bothChairsPropose: true }, LIMITS)).toEqual([]);
  });

  test("cooldown expires after the configured months", () => {
    const ctx = { ...baseCtx, lastStopExecutionTs: T0 - 200 * DAY };
    expect(validateEntry(plan(), ctx, LIMITS)).toEqual([]);
  });

  test("sector, factor-tilt, and theme caps are enforced", () => {
    const ctx = {
      ...baseCtx,
      exposure: { sectorPct: 24, factorTiltPct: 49.5, themePctByTag: { semis: 29 } },
    };
    const rules = validateEntry(plan(), ctx, LIMITS).map((v) => v.rule);
    expect(rules).toContain("sector-cap");
    expect(rules).toContain("factor-tilt-cap");
    expect(rules).toContain("theme-cap");
  });
});

function proposal(overrides: Partial<OrderProposal> = {}): OrderProposal {
  return {
    proposalId: "p-1",
    ts: T0,
    planHash: "abc123",
    trigger: "entry",
    riskDirection: "increase",
    side: "buy",
    symbol: "005930",
    qty: 10,
    expectedFrictionKrw: 1200,
    budgetAfterPct: 8,
    expiresTs: T0 + DAY,
    ...overrides,
  };
}

describe("validateProposal", () => {
  const ctx = { turnoverUsedPct: 0, proposalTurnoverPct: 2, inEarningsBlackout: false };

  test("riskDirection must match the trigger", () => {
    const forged = proposal({ trigger: "stop", side: "sell", riskDirection: "increase" });
    expect(validateProposal(forged, ctx, LIMITS).map((v) => v.rule)).toContain("risk-direction");
  });

  test("budget binds increases only — a stop over budget passes", () => {
    const over = { ...ctx, turnoverUsedPct: 9.5 };
    expect(validateProposal(proposal(), over, LIMITS).map((v) => v.rule)).toContain("order-budget");
    const stop = proposal({ trigger: "stop", side: "sell", riskDirection: "reduce" });
    expect(validateProposal(stop, over, LIMITS)).toEqual([]);
  });

  test("earnings blackout refuses ADDs but not stops", () => {
    const blackout = { ...ctx, inEarningsBlackout: true };
    const add = proposal({ trigger: "add", riskDirection: "increase" });
    expect(validateProposal(add, blackout, LIMITS).map((v) => v.rule)).toContain("earnings-blackout");
    const stop = proposal({ trigger: "stop", side: "sell", riskDirection: "reduce" });
    expect(validateProposal(stop, blackout, LIMITS)).toEqual([]);
  });

  test("band-rebalance derives direction from side", () => {
    const sell = proposal({ trigger: "band-rebalance", side: "sell", riskDirection: "reduce" });
    expect(validateProposal(sell, ctx, LIMITS)).toEqual([]);
    const buyForged = proposal({ trigger: "band-rebalance", side: "buy", riskDirection: "reduce" });
    expect(validateProposal(buyForged, ctx, LIMITS).map((v) => v.rule)).toContain("risk-direction");
  });
});

describe("validateApproval", () => {
  function token(overrides: Partial<ApprovalToken> = {}): ApprovalToken {
    return {
      proposalId: "p-1",
      approvedTs: T0,
      approver: "owner",
      secondKeyTs: null,
      sessionNonce: "nonce-1",
      ...overrides,
    };
  }

  test("small risk-increasing order needs one key", () => {
    expect(validateApproval(proposal(), token(), 1_000_000, LIMITS)).toEqual([]);
  });

  test("large risk-increasing order needs a second key ≥24h later", () => {
    expect(validateApproval(proposal(), token(), 10_000_000, LIMITS).map((v) => v.rule)).toContain("two-key");
    const early = token({ secondKeyTs: T0 + DAY / 2 });
    expect(validateApproval(proposal(), early, 10_000_000, LIMITS).map((v) => v.rule)).toContain("two-key-gap");
    const ok = token({ secondKeyTs: T0 + DAY + 1 });
    expect(validateApproval(proposal(), ok, 10_000_000, LIMITS)).toEqual([]);
  });

  test("a LARGE STOP never needs the second key — exits are not delayed", () => {
    const stop = proposal({ trigger: "stop", side: "sell", riskDirection: "reduce" });
    expect(validateApproval(stop, token(), 50_000_000, LIMITS)).toEqual([]);
  });

  test("expired proposal and mismatched token are refused", () => {
    const late = token({ approvedTs: T0 + 2 * DAY });
    expect(validateApproval(proposal(), late, 1_000, LIMITS).map((v) => v.rule)).toContain("proposal-expired");
    const wrong = token({ proposalId: "p-999" });
    expect(validateApproval(proposal(), wrong, 1_000, LIMITS).map((v) => v.rule)).toContain("token-binding");
  });
});

describe("refuseIfViolated", () => {
  test("throws with every violation named", () => {
    expect(() =>
      refuseIfViolated([{ rule: "dead-money", detail: "36mo row must resolve" }], "plan for 005930"),
    ).toThrow(/PolicyGate refused plan for 005930: \[dead-money\]/);
  });
});
