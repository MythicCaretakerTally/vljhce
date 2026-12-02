// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Builds web/data.json by running the REAL engine on the synthetic panel —
 * the web UI renders actual ScreenEngine / ExpectationEngine / DebateDesk /
 * PlanAuthor output, not hand-drawn numbers. LLM calls are scripted (same
 * stub the E2E uses); swap in the Anthropic adapter for live debates.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "../src/core/ledger";
import { mintCapability } from "../src/core/tiers";
import { PriceStore } from "../src/data/price-store";
import type { DailyBar } from "../src/data/price-store";
import { FundamentalStore } from "../src/data/fundamental-store";
import type { FundamentalPoint } from "../src/data/fundamental-store";
import { runDebate } from "../src/debate/debate-desk";
import { fixtureDraftPlan, fixtureFiling, ScriptedLlm } from "../src/debate/fixtures";
import { loadCostConfig } from "../src/exec/cost-ruler";
import { PaperBook } from "../src/exec/paper-book";
import { loadModelRegistry } from "../src/llm/model-registry";
import { PersonaLibrary } from "../src/llm/persona-library";
import { savePlan } from "../src/orders/plan-author";
import { loadLimits } from "../src/policy/limits";
import { buildConsoleReviewPack } from "../src/review/console-review-pack";
import { presentReviewPack } from "../src/review/review-presentation";
import { computeImpliedExpectations } from "../src/screen/expectation-engine";
import type { ScreenCandidate, ScreenConfig } from "../src/screen/screen-engine";
import { runScreen } from "../src/screen/screen-engine";
import type { ScenarioSet } from "../src/schemas/scenario";

const DAY = 24 * 60 * 60 * 1000;
const YEAR = 365 * DAY;
const T0 = Date.UTC(2025, 8, 15);
const REPO_ROOT = new URL("..", import.meta.url).pathname;

const LIMITS = loadLimits(join(REPO_ROOT, "config/limits.json"));
const COSTS = loadCostConfig(join(REPO_ROOT, "config/costs.json"));
const MODELS = loadModelRegistry(join(REPO_ROOT, "config/models.json"));
const PERSONAS = new PersonaLibrary(join(REPO_ROOT, "skills/personas"), join(REPO_ROOT, "config/personas.json"));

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

function seededNoise(i: number): number {
  return Math.sin(i * 12.9898) * 0.006; // deterministic, no Math.random
}

function bars(count: number, drift: number): DailyBar[] {
  let close = 100;
  return Array.from({ length: count }, (_, i) => {
    close *= 1 + drift + seededNoise(i);
    return { ts: T0 + i * DAY, close: Number(close.toFixed(3)), dollarVolume: 1_000_000 };
  });
}

function annualPoints(scale: number): FundamentalPoint[] {
  return [0, 1, 2].map((year) => ({
    fiscalDate: T0 - (3 - year) * YEAR,
    availabilityTs: T0 - (3 - year) * YEAR + 90 * DAY,
    eps: 30 * scale,
    bookValuePerShare: 300,
    netIncome: 12e9 * scale,
    totalEquity: 100e9,
    totalAssets: 150e9 * (1 + 0.03 * year),
    operatingCashFlow: 13e9 * scale,
    operatingIncome: 14e9 * scale,
    interestExpense: 1e9,
    sharesOutstanding: 4e8,
    revenue: null,
  }));
}

async function main(): Promise<void> {
  const asOf = T0 + 319 * DAY;
  const prices = new PriceStore();
  const fundamentals = new FundamentalStore();
  const universe = [
    { symbol: "WINNER", drift: 0.004 },
    { symbol: "MID", drift: 0.002 },
    { symbol: "LAGGARD", drift: 0.0005 },
    { symbol: "NOFIL", drift: 0.003 },
  ];
  for (const { symbol, drift } of universe) prices.importSeries({ market: "kr", symbol }, bars(320, drift));
  for (const symbol of ["WINNER", "MID", "LAGGARD"]) fundamentals.import({ market: "kr", symbol }, annualPoints(1));

  const candidates: ScreenCandidate[] = universe.map(({ symbol }) => {
    const key = { market: "kr" as const, symbol };
    const series = prices.barsAsOf(key, asOf);
    return {
      symbol,
      bars: series,
      fundamentals: fundamentals.metricsAsOf(key, asOf, series[series.length - 1]!.close),
      sector: "tech",
    };
  });
  const screen = runScreen(candidates, SCREEN, "demo-v1");
  const row = screen.shortlist[0]!;
  const entryPrice = prices.lastBar({ market: "kr", symbol: row.symbol }, asOf)!.close;

  const implied = computeImpliedExpectations({
    symbol: row.symbol,
    ts: asOf,
    screenVersion: screen.screenVersion,
    wacc: 0.09,
    epsToPrice: row.epsToPrice,
    bookToPrice: 300 / entryPrice,
    roe: row.roe,
  });

  const scenarioAt = (mult: number) => Number((entryPrice * mult).toFixed(2));
  const scenarios: ScenarioSet = [
    { case: "bull", probability: 0.25, price12moTarget: scenarioAt(1.45), thesisCondition: "share gain + margin hold" },
    { case: "base", probability: 0.45, price12moTarget: scenarioAt(1.18), thesisCondition: "earnings compound at trend" },
    { case: "bear", probability: 0.2, price12moTarget: scenarioAt(0.85), thesisCondition: "cycle rolls over" },
    { case: "tail", probability: 0.1, price12moTarget: scenarioAt(0.6), thesisCondition: "demand shock + multiple derate" },
  ];
  const bullFiling = fixtureFiling("propose", { scenarios });
  const bearFiling = fixtureFiling("propose", {
    thesis: { claim: "cyclical peak", mechanism: "downcycle compresses EPS", falsifier: "inventory days normalize while margins hold", horizonMonths: 12 },
    scenarios,
    draftPlan: fixtureDraftPlan({ entryWeightPct: 1 }),
  });
  const synthesis = {
    decision: "propose",
    synthesizedDraft: fixtureDraftPlan(),
    rationale: "Implied growth of the current price sits below the demonstrated rate; both falsifiers fail on filed evidence.",
    addressedFalsifiers: Object.fromEntries(
      [bearFiling.thesis.falsifier, ...bearFiling.keyRisks].map((f) => [f, "contradicted by the filed inventory table"]),
    ),
  };
  const llm = new ScriptedLlm([
    { match: (p) => p.includes("case FOR"), response: bullFiling },
    { match: (p) => p.includes("case AGAINST"), response: bearFiling },
    { match: (p) => p.includes("Attack the opponent"), response: { text: "stop too tight for realized vol", attacks: ["stop"] } },
    { match: (p) => p.includes("Decide PASS or PROPOSE"), response: synthesis },
  ]);
  const record = await runDebate(
    { symbol: row.symbol, ts: asOf, cycle: "2026-08 monthly", factorRow: row, implied, evidenceText: "10-K excerpt [filed]", screenVersion: screen.screenVersion },
    { llm, models: MODELS, personas: PERSONAS },
  );

  const owner = mintCapability("owner", "human", "T3");
  const plan = savePlan(
    {
      draft: record.synthesizedDraft!,
      symbol: row.symbol,
      market: "kr",
      thesisId: record.debateId,
      universeVersion: "u-demo",
      entry: { ts: asOf, price: entryPrice },
      disagreementScore: record.disagreementScore,
    },
    owner,
    LIMITS,
  );

  const book = new PaperBook(COSTS, { market: "kr", capital: 10_000_000 });
  book.applyTargets([{ symbol: row.symbol, weightPct: plan.entry.weightPct }], { [row.symbol]: entryPrice }, asOf);
  const paperPosition = book.position(row.symbol);
  const benchmarkWindowStartTs = asOf - 30 * DAY;
  const benchmarkStart = prices.lastBar(
    { market: "kr", symbol: row.symbol },
    benchmarkWindowStartTs,
  );
  if (!paperPosition || !benchmarkStart) {
    throw new Error("demo review inputs are incomplete");
  }
  const review = presentReviewPack(
    buildConsoleReviewPack({
      asOfTs: asOf,
      benchmark: {
        id: `paper-proxy:kr:${row.symbol}`,
        windowStartTs: benchmarkWindowStartTs,
        returnPct: (entryPrice / benchmarkStart.close - 1) * 100,
      },
      paperBookId: "demo-paper-book",
      paperEquity: book.equity({ [row.symbol]: entryPrice }),
      policyVersion: "limits-v1",
      limits: LIMITS,
      positions: [
        {
          plan,
          priceTs: asOf,
          price: entryPrice,
          marketValue: paperPosition.qty * entryPrice,
          currentWeightPct: plan.entry.weightPct,
          sector: row.sector,
          themes: plan.themeTags,
          fundamentalAvailable:
            fundamentals.latestAsOf(
              { market: "kr", symbol: row.symbol },
              asOf,
            ) !== null,
          dissentRef: `debate:${record.debateId}`,
        },
      ],
    }),
  );

  const ledger = new Ledger(join(mkdtempSync(join(tmpdir(), "aip-demo-")), "ledger.jsonl"));
  const pipeline = mintCapability("pipeline", "deterministic", "T0");
  const desk = mintCapability("debate-desk", "non-deterministic", "T1");
  const proposer = mintCapability("order-proposer", "deterministic", "T2");
  ledger.append(pipeline, "data.import", { ts: asOf, payload: { symbols: universe.length } });
  ledger.append(pipeline, "screen.run", { ts: asOf, payload: { shortlist: screen.shortlist.map((r) => r.symbol) } });
  ledger.append(desk, "thesis.saved", { ts: asOf, payload: { debateId: record.debateId, decision: record.decision } });
  ledger.append(owner, "plan.approved", { ts: asOf, planHash: plan.planHash, payload: { symbol: row.symbol } });
  ledger.append(proposer, "proposal.emitted", { ts: asOf, planHash: plan.planHash, payload: { trigger: "entry" } });
  ledger.append(owner, "approval.granted", { ts: asOf, planHash: plan.planHash, payload: {} });
  ledger.append(proposer, "order.filled", { ts: asOf, planHash: plan.planHash, payload: { symbol: row.symbol } });

  const data = {
    generatedAt: asOf,
    symbol: row.symbol,
    entry: { ts: asOf, price: entryPrice, weightPct: plan.entry.weightPct },
    priceBars: prices.barsAsOf({ market: "kr", symbol: row.symbol }, asOf).map((b) => ({ ts: b.ts, close: b.close })),
    plan: {
      planHash: plan.planHash,
      horizons: plan.horizons,
      addTranchesMax: plan.addTranchesMax,
      maxWeightPct: plan.maxWeightPct,
      themeTags: plan.themeTags,
    },
    scenarios,
    implied,
    screen: {
      screenVersion: screen.screenVersion,
      shortlist: screen.shortlist,
      excluded: screen.excluded,
    },
    debate: {
      decision: record.decision,
      disagreementScore: record.disagreementScore,
      rationale: record.rationale,
      dissent: { role: record.dissent.role, claim: record.dissent.thesis.claim, falsifier: record.dissent.thesis.falsifier },
      modelConfigHash: record.modelConfigHash,
      libraryVersion: record.libraryVersion,
      models: MODELS.config,
    },
    review,
    ledger: ledger.readAll(),
  };
  const outPath = join(REPO_ROOT, "web/data.json");
  writeFileSync(outPath, JSON.stringify(data, null, 1), "utf8");
  console.log(`wrote ${outPath}: ${data.priceBars.length} bars, shortlist ${data.screen.shortlist.length}, ledger ${data.ledger.length} events`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
