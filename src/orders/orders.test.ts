// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import { mintCapability } from "../core/tiers";
import { fixtureDraftPlan, fixtureRow } from "../debate/fixtures";
import type { CostConfig } from "../exec/cost-ruler";
import { PaperBook } from "../exec/paper-book";
import type { Limits } from "../policy/limits";
import { savePlan } from "./plan-author";
import { ApprovalDesk } from "./approval-desk";
import { activeRow, proposeEntry, proposeFromBands } from "./order-proposer";

const T0 = 1_700_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const COSTS: CostConfig = { frictionBps: { kr: 25, us: 15, coin: 30 } };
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
const OWNER = mintCapability("owner", "human", "T3");
const CTX = { equity: 1_000_000, turnoverUsedPct: 0, monthlyTurnoverBudgetPct: 10 };

function makePlan(disagreement = 0) {
  return savePlan(
    {
      draft: fixtureDraftPlan(),
      symbol: "005930",
      market: "kr",
      thesisId: "t-1",
      universeVersion: "u-1",
      entry: { ts: T0, price: 100 },
      disagreementScore: disagreement,
    },
    OWNER,
    LIMITS,
  );
}

describe("savePlan", () => {
  test("human T3 save produces a hashed, gate-validated plan", () => {
    const plan = makePlan();
    expect(plan.planHash).toMatch(/^[0-9a-f]{16}$/);
    expect(plan.entry.weightPct).toBe(2);
    expect(plan.createdBy).toBe("human");
  });

  test("disagreement caps the entry weight through the one sizing channel", () => {
    const contested = makePlan(1.0);
    expect(contested.entry.weightPct).toBeCloseTo(2 * (1 - 0.8)); // k=0.8 ⇒ 0.4%
  });

  test("a non-human or sub-T3 saver is refused", () => {
    const daemon = mintCapability("monitor", "deterministic", "T1");
    expect(() =>
      savePlan(
        {
          draft: fixtureDraftPlan(),
          symbol: "005930",
          market: "kr",
          thesisId: "t",
          universeVersion: "u",
          entry: { ts: T0, price: 100 },
          disagreementScore: 0,
        },
        daemon,
        LIMITS,
      ),
    ).toThrow(/capability refused/);
  });

  test("a policy-violating draft is refused at save (gate runs on the real plan)", () => {
    const badDraft = fixtureDraftPlan({ maxWeightPct: 50 });
    expect(() =>
      savePlan(
        {
          draft: badDraft,
          symbol: "005930",
          market: "kr",
          thesisId: "t",
          universeVersion: "u",
          entry: { ts: T0, price: 100 },
          disagreementScore: 0,
        },
        OWNER,
        LIMITS,
      ),
    ).toThrow(/per-name-cap/);
  });
});

describe("order proposer", () => {
  test("entry proposal sizes from weight and carries plan hash + friction + expiry", () => {
    const plan = makePlan();
    const proposal = proposeEntry(plan, 100, T0, COSTS, CTX);
    expect(proposal.qty * 100).toBeCloseTo(20_000); // 2% of 1M
    expect(proposal.planHash).toBe(plan.planHash);
    expect(proposal.riskDirection).toBe("increase");
    expect(proposal.expectedFrictionKrw).toBeCloseTo(50); // 25bp of 20k
    expect(proposal.expiresTs).toBe(T0 + 3 * DAY);
  });

  test("activeRow picks the governing horizon by elapsed time", () => {
    const plan = makePlan();
    expect(activeRow(plan, T0 + 30 * DAY).months).toBe(3);
    expect(activeRow(plan, T0 + 200 * DAY).months).toBe(12);
    expect(activeRow(plan, T0 + 40 * 30 * DAY).months).toBe(36);
  });

  test("band scan: stop fires below the band even on a gap, add respects tranche budget, take sells the fraction", () => {
    const plan = makePlan();
    const book = new PaperBook(COSTS, { market: "kr", capital: 1_000_000 });
    book.applyTargets([{ symbol: "005930", weightPct: 2 }], { "005930": 100 }, T0);

    // gap far through the stop: still a stop proposal at the next tradable price
    const stop = proposeFromBands(plan, book, 50, T0 + DAY, COSTS, CTX, 0)!;
    expect(stop.trigger).toBe("stop");
    expect(stop.riskDirection).toBe("reduce");
    expect(stop.qty).toBeCloseTo(book.position("005930")!.qty);

    const add = proposeFromBands(plan, book, 88, T0 + DAY, COSTS, CTX, 0)!;
    expect(add.trigger).toBe("add");
    expect(proposeFromBands(plan, book, 88, T0 + DAY, COSTS, CTX, 2)).toBeNull(); // tranches exhausted ⇒ WAIT

    const take = proposeFromBands(plan, book, 130, T0 + DAY, COSTS, CTX, 0)!;
    expect(take.trigger).toBe("take");
    expect(take.qty).toBeCloseTo(book.position("005930")!.qty * 0.5);

    expect(proposeFromBands(plan, book, 102, T0 + DAY, COSTS, CTX, 0)).toBeNull(); // WAIT band
  });
});

describe("approval desk", () => {
  test("only a human T3 token opens a session", () => {
    expect(() => new ApprovalDesk(mintCapability("cron", "deterministic", "T2"))).toThrow(/capability refused/);
    expect(() => new ApprovalDesk(OWNER)).not.toThrow();
  });

  test("small increase executes on one key; large needs the 24h second key", () => {
    const desk = new ApprovalDesk(OWNER);
    const plan = makePlan();
    const proposal = proposeEntry(plan, 100, T0, COSTS, CTX);

    const token = desk.firstKey(proposal, T0);
    expect(() => desk.assertExecutable(proposal, token, 20_000, LIMITS)).not.toThrow();
    expect(() => desk.assertExecutable(proposal, token, 50_000_000, LIMITS)).toThrow(/two-key/);
    const early = desk.secondKey(token, T0 + DAY / 2);
    expect(() => desk.assertExecutable(proposal, early, 50_000_000, LIMITS)).toThrow(/two-key-gap/);
    const complete = desk.secondKey(token, T0 + DAY + 1);
    expect(() => desk.assertExecutable(proposal, complete, 50_000_000, LIMITS)).not.toThrow();
  });

  test("refuses a forged risk direction at the approval boundary", () => {
    const desk = new ApprovalDesk(OWNER);
    const proposal = proposeEntry(makePlan(), 100, T0, COSTS, CTX);
    const forged: typeof proposal = { ...proposal, riskDirection: "reduce" };
    const token = desk.firstKey(forged, T0);

    expect(() => desk.assertExecutable(forged, token, 50_000_000, LIMITS)).toThrow(/risk-direction/);
  });

  test("a large STOP executes on one key — exits are never delayed", () => {
    const desk = new ApprovalDesk(OWNER);
    const plan = makePlan();
    const book = new PaperBook(COSTS, { market: "kr", capital: 100_000_000 });
    book.applyTargets([{ symbol: "005930", weightPct: 8 }], { "005930": 100 }, T0);
    const stop = proposeFromBands(plan, book, 50, T0 + DAY, COSTS, { ...CTX, equity: 100_000_000 }, 0)!;
    const token = desk.firstKey(stop, T0 + DAY);
    expect(() => desk.assertExecutable(stop, token, 50_000_000, LIMITS)).not.toThrow();
  });

  test("a token from another session is refused", () => {
    const deskA = new ApprovalDesk(OWNER);
    const deskB = new ApprovalDesk(OWNER);
    const proposal = proposeEntry(makePlan(), 100, T0, COSTS, CTX);
    const foreign = deskB.firstKey(proposal, T0);
    expect(() => deskA.assertExecutable(proposal, foreign, 1_000, LIMITS)).toThrow(/different session/);
  });
});
