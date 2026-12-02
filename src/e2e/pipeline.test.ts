// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * E2E — the full money path on synthetic data with a scripted LLM:
 *
 * ingest → screen (research-sourced candidate included, no bypass) →
 * implied expectations → debate (isolated filings, synthesis) → human plan
 * save (disagreement cap) → entry proposal → approval → paper fill → crash →
 * monitor stop notice → stop proposal → single-key approval (two-key
 * exemption for exits asserted) → fill → kill drill → ledger replay.
 *
 * Every capital-releasing step goes through the audited path; the ledger
 * reproduces the sequence at the end.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { Ledger } from "../core/ledger";
import { mintCapability } from "../core/tiers";
import { PriceStore } from "../data/price-store";
import type { DailyBar } from "../data/price-store";
import { FundamentalStore } from "../data/fundamental-store";
import type { FundamentalPoint } from "../data/fundamental-store";
import { runDebate } from "../debate/debate-desk";
import { fixtureDraftPlan, fixtureFiling, fixtureRow, ScriptedLlm } from "../debate/fixtures";
import { proposeCandidates } from "../debate/research-agent";
import { loadCostConfig } from "../exec/cost-ruler";
import { PaperBook } from "../exec/paper-book";
import { loadModelRegistry } from "../llm/model-registry";
import { PersonaLibrary } from "../llm/persona-library";
import { inEarningsBlackout, scanBands } from "../monitor/monitor";
import { ApprovalDesk } from "../orders/approval-desk";
import { proposeEntry, proposeFromBands } from "../orders/order-proposer";
import { savePlan } from "../orders/plan-author";
import { loadLimits } from "../policy/limits";
import { refuseIfViolated, validateEntry, validateProposal } from "../policy/policy-gate";
import { computeImpliedExpectations } from "../screen/expectation-engine";
import type { ScreenCandidate, ScreenConfig } from "../screen/screen-engine";
import { runScreen } from "../screen/screen-engine";

const DAY = 24 * 60 * 60 * 1000;
const YEAR = 365 * DAY;
const T0 = 1_700_000_000_000;
const REPO_ROOT = new URL("../..", import.meta.url).pathname;

// Real config files — the E2E also proves they parse and fail closed.
const LIMITS = loadLimits(join(REPO_ROOT, "config/limits.json"));
const COSTS = loadCostConfig(join(REPO_ROOT, "config/costs.json"));
const MODELS = loadModelRegistry(join(REPO_ROOT, "config/models.json"));
const PERSONAS = new PersonaLibrary(join(REPO_ROOT, "skills/personas"), join(REPO_ROOT, "config/personas.json"));

// Screen config scaled to the synthetic panel.
const SCREEN: ScreenConfig = {
  momentumTopFraction: 0.5,
  trendDays: 200,
  volWindowDays: 63,
  volExcludeTopFraction: 0.1,
  amihudWindowDays: 63,
  amihudTopFraction: 1.0,
  liquidityFloor: { kr: 1_000, us: 1_000, coin: 1_000 },
  liquidityWindowDays: 21,
  epMin: 0.03,
  roeMin: 0.08,
  roeFloor3yMin: 0,
  pbPercentileMax: 0.95,
  vetoes: { accrualsRatioMax: 0.1, assetGrowthTopFraction: 0.34, interestCoverageMin: 3, netIssuanceMax: 0.05 },
};

function risingBars(count: number, drift: number): DailyBar[] {
  let close = 100;
  return Array.from({ length: count }, (_, i) => {
    close *= 1 + drift + (i % 2 === 0 ? 0.001 : -0.001);
    return { ts: T0 + i * DAY, close, dollarVolume: 1_000_000 };
  });
}

function annualPoints(epsScale: number): FundamentalPoint[] {
  return [0, 1, 2].map((year) => ({
    fiscalDate: T0 - (3 - year) * YEAR,
    availabilityTs: T0 - (3 - year) * YEAR + 90 * DAY,
    eps: 30 * epsScale,
    bookValuePerShare: 300,
    netIncome: 12e9 * epsScale,
    totalEquity: 100e9,
    totalAssets: 150e9 * (1 + 0.03 * year),
    operatingCashFlow: 13e9 * epsScale,
    operatingIncome: 14e9 * epsScale,
    interestExpense: 1e9,
    sharesOutstanding: 4e8,
    revenue: null,
  }));
}

describe("E2E money path", () => {
  test("screen → debate → human save → approval → fill → crash → stop → kill drill → ledger replay", async () => {
    const asOf = T0 + 319 * DAY;
    const dir = mkdtempSync(join(tmpdir(), "aip-e2e-"));
    const ledger = new Ledger(join(dir, "ledger.jsonl"));

    // Capability wiring — one token per service, minted once.
    const pipeline = mintCapability("pipeline", "deterministic", "T0");
    const debateDesk = mintCapability("debate-desk", "non-deterministic", "T1");
    const researcher = mintCapability("research-agent", "non-deterministic", "T1");
    const proposer = mintCapability("order-proposer", "deterministic", "T2");
    const owner = mintCapability("owner", "human", "T3");

    // ── S1/S2: ingest (PIT stores) ─────────────────────────────────────────
    const prices = new PriceStore();
    const fundamentals = new FundamentalStore();
    const universe = ["WINNER", "MID", "LAGGARD", "NOFIL"];
    prices.importSeries({ market: "kr", symbol: "WINNER" }, risingBars(320, 0.004));
    prices.importSeries({ market: "kr", symbol: "MID" }, risingBars(320, 0.002));
    prices.importSeries({ market: "kr", symbol: "LAGGARD" }, risingBars(320, 0.0005));
    prices.importSeries({ market: "kr", symbol: "NOFIL" }, risingBars(320, 0.003));
    for (const symbol of ["WINNER", "MID", "LAGGARD"]) {
      fundamentals.import({ market: "kr", symbol }, annualPoints(1));
    }
    ledger.append(pipeline, "data.import", { ts: asOf, payload: { symbols: universe.length } });
    expect(prices.isFresh({ market: "kr", symbol: "WINNER" }, asOf, 3 * DAY)).toBe(true);

    // ── S2.5: research sourcing — proposes LAGGARD; it still faces S3 ──────
    const researchLlm = new ScriptedLlm([
      { match: () => true, response: [{ symbol: "LAGGARD", rationale: "spinoff not yet in the momentum window" }] },
    ]);
    const sourced = await proposeCandidates(
      { universeSymbols: universe, marketContext: "KR breadth improving", ts: asOf },
      { llm: researchLlm, models: MODELS },
    );
    ledger.append(researcher, "research.proposed", { ts: asOf, payload: { sourced } });

    // ── S3: screen (sourced candidate merged — same gates as everyone) ─────
    const candidates: ScreenCandidate[] = [...new Set([...universe, ...sourced.map((s) => s.symbol)])].map((symbol) => {
      const key = { market: "kr" as const, symbol };
      const bars = prices.barsAsOf(key, asOf);
      const lastClose = bars[bars.length - 1]!.close;
      return { symbol, bars, fundamentals: fundamentals.metricsAsOf(key, asOf, lastClose), sector: "tech" };
    });
    const screen = runScreen(candidates, SCREEN, "screen-e2e");
    ledger.append(pipeline, "screen.run", { ts: asOf, payload: { shortlist: screen.shortlist.map((r) => r.symbol) } });

    expect(screen.shortlist.map((r) => r.symbol)).toEqual(["WINNER"]);
    expect(screen.excluded.find((e) => e.symbol === "NOFIL")!.gate).toBe("no-visible-filing");
    expect(screen.excluded.find((e) => e.symbol === "LAGGARD")).toBeDefined(); // sourced ≠ exempt

    // ── S3.5: implied expectations ─────────────────────────────────────────
    const row = screen.shortlist[0]!;
    const implied = computeImpliedExpectations({
      symbol: row.symbol,
      ts: asOf,
      screenVersion: screen.screenVersion,
      wacc: 0.09,
      epsToPrice: row.epsToPrice,
      bookToPrice: 300 / prices.lastBar({ market: "kr", symbol: "WINNER" }, asOf)!.close,
      roe: row.roe,
    });

    // ── S4: debate (scripted) ──────────────────────────────────────────────
    const bullFiling = fixtureFiling("propose");
    const bearFiling = fixtureFiling("propose", {
      thesis: { claim: "cyclical peak", mechanism: "downcycle", falsifier: "inventory days normalize", horizonMonths: 12 },
      draftPlan: fixtureDraftPlan({ entryWeightPct: 1 }),
    });
    const synthesis = {
      decision: "propose",
      synthesizedDraft: fixtureDraftPlan(),
      rationale: "growth survives both falsifiers on filed evidence",
      addressedFalsifiers: Object.fromEntries(
        [bearFiling.thesis.falsifier, ...bearFiling.keyRisks].map((f) => [f, "contradicted by filings"]),
      ),
    };
    const debateLlm = new ScriptedLlm([
      { match: (p) => p.includes("case FOR"), response: bullFiling },
      { match: (p) => p.includes("case AGAINST"), response: bearFiling },
      { match: (p) => p.includes("Attack the opponent"), response: { text: "stop too tight", attacks: ["stop"] } },
      { match: (p) => p.includes("Decide PASS or PROPOSE"), response: synthesis },
    ]);
    const record = await runDebate(
      {
        symbol: "WINNER",
        ts: asOf,
        cycle: "2026-08 monthly",
        factorRow: row,
        implied,
        evidenceText: "10-K excerpt [filed]",
        screenVersion: screen.screenVersion,
      },
      { llm: debateLlm, models: MODELS, personas: PERSONAS },
    );
    ledger.append(debateDesk, "thesis.saved", { ts: asOf, payload: { debateId: record.debateId, decision: record.decision } });
    expect(record.decision).toBe("propose");
    expect(record.dissent.role).toBe("bear");
    expect(record.disagreementScore).toBeGreaterThan(0); // plans differ on entry weight

    // ── S5: human save through the gate (disagreement caps the entry) ──────
    const entryPrice = prices.lastBar({ market: "kr", symbol: "WINNER" }, asOf)!.close;
    const plan = savePlan(
      {
        draft: record.synthesizedDraft!,
        symbol: "WINNER",
        market: "kr",
        thesisId: record.debateId,
        universeVersion: "u-2026-08",
        entry: { ts: asOf, price: entryPrice },
        disagreementScore: record.disagreementScore,
      },
      owner,
      LIMITS,
    );
    ledger.append(owner, "plan.approved", { ts: asOf, planHash: plan.planHash, payload: { symbol: "WINNER" } });
    expect(plan.entry.weightPct).toBeLessThan(record.synthesizedDraft!.entryWeightPct);

    refuseIfViolated(
      validateEntry(
        plan,
        {
          nowTs: asOf,
          lastStopExecutionTs: null,
          bothChairsPropose: true,
          exposure: { sectorPct: 0, factorTiltPct: 0, themePctByTag: {} },
        },
        LIMITS,
      ),
      "entry context",
    );

    // ── S6→S8: entry proposal → approval → fill ────────────────────────────
    const book = new PaperBook(COSTS, { market: "kr", capital: 10_000_000 });
    const shadow = new PaperBook(COSTS, { market: "kr", capital: 10_000_000 });
    const ctx = { equity: book.equity({}), turnoverUsedPct: 0, monthlyTurnoverBudgetPct: LIMITS.monthlyTurnoverBudgetPct };
    const entryProposal = proposeEntry(plan, entryPrice, asOf, COSTS, ctx);
    expect(inEarningsBlackout([], asOf, LIMITS.earningsBlackout)).toBe(false);
    refuseIfViolated(
      validateProposal(
        entryProposal,
        { turnoverUsedPct: 0, proposalTurnoverPct: plan.entry.weightPct, inEarningsBlackout: false },
        LIMITS,
      ),
      "entry proposal",
    );
    ledger.append(proposer, "proposal.emitted", { ts: asOf, planHash: plan.planHash, payload: { trigger: "entry" } });

    const desk = new ApprovalDesk(owner);
    const entryToken = desk.firstKey(entryProposal, asOf);
    const entryNotional = entryProposal.qty * entryPrice;
    desk.assertExecutable(entryProposal, entryToken, entryNotional, LIMITS);
    ledger.append(owner, "approval.granted", { ts: asOf, planHash: plan.planHash, payload: { proposalId: entryProposal.proposalId } });

    const entryFills = book.applyTargets([{ symbol: "WINNER", weightPct: plan.entry.weightPct }], { WINNER: entryPrice }, asOf);
    ledger.append(proposer, "order.filled", { ts: asOf, planHash: plan.planHash, payload: { fills: entryFills.length } });
    expect(book.position("WINNER")).not.toBeNull();

    // Shadow no-debate arm holds the raw shortlist equal-weight, mark-only.
    shadow.applyTargets([{ symbol: "WINNER", weightPct: 5 }], { WINNER: entryPrice }, asOf);
    book.mark({ WINNER: entryPrice }, 100);
    shadow.mark({ WINNER: entryPrice }, 100);
    ledger.append(pipeline, "shadow.marked", { ts: asOf, payload: { excess: shadow.excessReturnPct() } });

    // ── crash: −30% gap through the stop band ──────────────────────────────
    const crashTs = asOf + 5 * DAY;
    const crashPrice = entryPrice * 0.7;
    book.mark({ WINNER: crashPrice }, 80); // bench crashed too
    const notices = scanBands([{ plan, addsUsed: 0 }], book, { WINNER: crashPrice }, crashTs);
    expect(notices).toEqual([
      expect.objectContaining({ symbol: "WINNER", band: "stop", planHash: plan.planHash }),
    ]);
    ledger.append(pipeline, "monitor.trigger", { ts: crashTs, planHash: plan.planHash, payload: notices[0] as unknown as Record<string, unknown> });

    const stopProposal = proposeFromBands(plan, book, crashPrice, crashTs, COSTS, { ...ctx, equity: book.equity({ WINNER: crashPrice }) }, 0)!;
    expect(stopProposal.trigger).toBe("stop");
    // budget nearly exhausted — a stop is refused for budget reasons NEVER
    refuseIfViolated(
      validateProposal(stopProposal, { turnoverUsedPct: 9.9, proposalTurnoverPct: 2, inEarningsBlackout: true }, LIMITS),
      "stop proposal",
    );
    ledger.append(proposer, "proposal.emitted", { ts: crashTs, planHash: plan.planHash, payload: { trigger: "stop" } });

    // single key clears a stop of ANY size — asserted against the two-key threshold
    const stopToken = desk.firstKey(stopProposal, crashTs);
    desk.assertExecutable(stopProposal, stopToken, LIMITS.twoKeyThresholdKrw * 10, LIMITS);
    ledger.append(owner, "approval.granted", { ts: crashTs, planHash: plan.planHash, payload: { proposalId: stopProposal.proposalId } });

    const stopFills = book.applyTargets([], { WINNER: crashPrice }, crashTs);
    ledger.append(proposer, "order.filled", { ts: crashTs, planHash: plan.planHash, payload: { fills: stopFills.length } });
    expect(book.position("WINNER")).toBeNull();
    expect(stopFills[0]!.side).toBe("sell");

    // book fell less than the bench (small position) ⇒ positive excess, both legs same window
    expect(book.excessReturnPct()).toBeGreaterThan(0);

    // ── kill drill on a sandbox copy — the drill is ledger-recorded ────────
    const sandbox = PaperBook.fromJSON(COSTS, book.toJSON());
    sandbox.kill({}, crashTs + DAY, "quarterly drill");
    expect(sandbox.stoppedAt).toBe(crashTs + DAY);
    expect(() => sandbox.applyTargets([{ symbol: "X", weightPct: 1 }], { X: 1 }, crashTs + 2 * DAY)).toThrow(/stopped/);
    ledger.append(owner, "drill.kill", { ts: crashTs + DAY, payload: { book: "sandbox" } });

    // ── ledger replay reproduces the whole sequence ────────────────────────
    const events = ledger.readAll();
    expect(events.map((e) => e.type)).toEqual([
      "data.import",
      "research.proposed",
      "screen.run",
      "thesis.saved",
      "plan.approved",
      "proposal.emitted",
      "approval.granted",
      "order.filled",
      "shadow.marked",
      "monitor.trigger",
      "proposal.emitted",
      "approval.granted",
      "order.filled",
      "drill.kill",
    ]);
    expect(events.every((e, i) => e.seq === i)).toBe(true);
    // the ND actor never appears above T1 anywhere in the record
    for (const event of events) {
      if (event.actor === "debate-desk" || event.actor === "research-agent") {
        expect(["T0", "T1"]).toContain(event.tier);
      }
    }
  });
});
