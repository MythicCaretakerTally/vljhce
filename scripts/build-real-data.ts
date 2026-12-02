// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Builds web/data.json from the REAL ingested stores (.data/stores/) — the
 * production screen config, real prices, real PIT fundamentals. EVERY screen
 * survivor gets a debate + a gate-checked plan; the console's order sheet
 * lists them all, and the chart follows the top-momentum survivor.
 *
 * The debate is scripted by default; pass --live with ANTHROPIC_API_KEY set
 * to run the actual persona debate through the Anthropic adapter.
 *
 * Usage: npm run ingest && npm run real:data [-- --live]
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDotEnv } from "../src/core/env";
import { Ledger } from "../src/core/ledger";
import { mintCapability } from "../src/core/tiers";
import { existsSync } from "node:fs";
import { PriceStore } from "../src/data/price-store";
import { FundamentalStore } from "../src/data/fundamental-store";
import { NewsStore } from "../src/data/news-store";
import { fetchGoogleNews } from "../src/data/adapters/news-rss";
import { analyzeNews } from "../src/analysis/news-analyzer";
import type { NewsSignal } from "../src/analysis/news-analyzer";
import { calibrationFor, computeCalibration, indicatorFires } from "../src/analysis/news-calibration";
import type { IndicatorCalibration, NewsIndicator } from "../src/analysis/news-calibration";
import { computeRegime } from "../src/analysis/market-regime";
import { fetchDartDisclosures, fetchEdgarDisclosures } from "../src/data/adapters/disclosures";
import { loadUniverse } from "../src/data/universe";
import { runDebate } from "../src/debate/debate-desk";
import type { LlmClient } from "../src/debate/debate-desk";
import { fixtureDraftPlan, fixtureFiling, ScriptedLlm } from "../src/debate/fixtures";
import type { DebateRecord } from "../src/debate/schemas";
import { AnthropicClient } from "../src/llm/anthropic-client";
import { loadCostConfig } from "../src/exec/cost-ruler";
import { PaperBook } from "../src/exec/paper-book";
import { loadModelRegistry } from "../src/llm/model-registry";
import { PersonaLibrary } from "../src/llm/persona-library";
import { savePlan } from "../src/orders/plan-author";
import { loadLimits } from "../src/policy/limits";
import { buildConsoleReviewPack } from "../src/review/console-review-pack";
import { presentReviewPack } from "../src/review/review-presentation";
import { computeImpliedExpectations } from "../src/screen/expectation-engine";
import type { ImpliedExpectations } from "../src/screen/expectation-engine";
import { loadScreenConfig, runScreen } from "../src/screen/screen-engine";
import type { FactorRow, ScreenCandidate } from "../src/screen/screen-engine";
import type { HorizonPlan } from "../src/schemas/plan";
import type { ScenarioSet } from "../src/schemas/scenario";

const REPO_ROOT = new URL("..", import.meta.url).pathname;
loadDotEnv(join(REPO_ROOT, ".env"));
const STORE_DIR = join(REPO_ROOT, ".data/stores");
const WACC = 0.09;
const MAX_POSITIONS = 5;

const LIMITS = loadLimits(join(REPO_ROOT, "config/limits.json"));
const COSTS = loadCostConfig(join(REPO_ROOT, "config/costs.json"));
const MODELS = loadModelRegistry(join(REPO_ROOT, "config/models.json"));
const PERSONAS = new PersonaLibrary(join(REPO_ROOT, "skills/personas"), join(REPO_ROOT, "config/personas.json"));

interface BuiltPosition {
  market: "kr" | "us";
  row: FactorRow;
  entryPrice: number;
  implied: ImpliedExpectations;
  scenarios: ScenarioSet;
  record: DebateRecord;
  plan: HorizonPlan;
  news: NewsSignal;
  firedIndicators: NewsIndicator[];
  newsCalibration: IndicatorCalibration[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NEWS_WINDOW_MS = 30 * DAY_MS;

function formatCalibration(rows: IndicatorCalibration[]): string {
  if (rows.length === 0) return "no indicators fired in the last 7 days";
  return rows
    .map((r) =>
      r.status === "measured"
        ? `${r.indicator}: measured — avg ${r.horizonDays}d excess ${r.avgExcessFwdPct}%p, hit-rate ${Math.round((r.hitRatePositive ?? 0) * 100)}%, n=${r.samples}`
        : `${r.indicator}: UNMEASURED (n=${r.samples} < min) — do not assume this signal matters`,
    )
    .join("; ");
}

function scenariosFor(entryPrice: number): ScenarioSet {
  const at = (mult: number) => Number((entryPrice * mult).toFixed(2));
  return [
    { case: "bull", probability: 0.25, price12moTarget: at(1.35), thesisCondition: "earnings beat the implied path" },
    { case: "base", probability: 0.45, price12moTarget: at(1.12), thesisCondition: "earnings match trend" },
    { case: "bear", probability: 0.2, price12moTarget: at(0.85), thesisCondition: "multiple compresses to sector median" },
    { case: "tail", probability: 0.1, price12moTarget: at(0.62), thesisCondition: "earnings shock + derate" },
  ];
}

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;

/**
 * Precise, symbol-specific plan conditions — every checkpoint is a falsifiable
 * test against NAMED numbers from this symbol's own filings, never "the
 * company looks fine". (Korean copy: these strings are the KO product surface
 * the order sheet renders verbatim.)
 */
function preciseDraftFor(metrics: { roe: number; roeFloor: number | null; epsToPrice: number; interestCoverage: number }) {
  const roeFloorPct = pct(metrics.roeFloor ?? metrics.roe * 0.7);
  const holdTest = `최신 연간 공시 기준 ① ROE ≥ ${roeFloorPct}(3년 하한) ② EPS가 직전 연도보다 감소하지 않음 ③ 순주식발행(희석) ≤ +5%`;
  const row = (months: 3 | 6 | 12 | 24 | 36, checkpoint: string) => ({
    months,
    stopLossPct: -20,
    addBelowPct: -10,
    waitBand: [-10, 15] as [number, number],
    takeProfitPct: 25,
    takeFraction: 0.5,
    thesisCheckpoint: checkpoint,
  });
  return {
    entryWeightPct: 2,
    addTranchesMax: 2,
    maxWeightPct: 6,
    themeTags: ["screen-survivor"],
    horizons: [
      row(3, holdTest),
      row(6, `${holdTest} ④ 이자보상배율 ≥ 3배 (현재 ${metrics.interestCoverage === Infinity ? "무부채" : `${metrics.interestCoverage.toFixed(1)}배`})`),
      row(12, `연간 공시: EPS ≥ 직전 연도 AND 현재가 기준 E/P ≥ 3% (진입 시 ${pct(metrics.epsToPrice)})`),
      row(24, `2개 회계연도 연속 EPS 성장 > 0 AND ROE ≥ ${roeFloorPct} 유지`),
      row(36, `36개월 종료 검토: 목표 미달 시 데드머니로 인정하고 정리 (예외 없음)`),
    ],
  };
}

function scriptedLlmFor(
  scenarios: ScenarioSet,
  metrics: { roe: number; roeFloor: number | null; epsToPrice: number; interestCoverage: number },
): LlmClient {
  const roeFloorPct = pct(metrics.roeFloor ?? metrics.roe * 0.7);
  const bearFalsifier = `2개 회계연도 연속 EPS 감소, 또는 연간 공시 ROE < ${roeFloorPct}`;
  const bull = fixtureFiling("propose", { scenarios });
  const bear = fixtureFiling("propose", {
    thesis: { claim: "the run is momentum, not earnings", mechanism: "mean reversion", falsifier: bearFalsifier, horizonMonths: 12 },
    scenarios,
    draftPlan: fixtureDraftPlan({ entryWeightPct: 1 }),
  });
  return new ScriptedLlm([
    { match: (p) => p.includes("case FOR"), response: bull },
    { match: (p) => p.includes("case AGAINST"), response: bear },
    { match: (p) => p.includes("Attack the opponent"), response: { text: "stop distance ignores realized vol", attacks: ["stop"] } },
    {
      match: (p) => p.includes("Decide PASS or PROPOSE"),
      response: {
        decision: "propose",
        synthesizedDraft: preciseDraftFor(metrics),
        rationale: "E/P and ROE clear the bar while the implied growth stays below the demonstrated rate.",
        addressedFalsifiers: Object.fromEntries([bearFalsifier, ...bear.keyRisks].map((f) => [f, "not present in the latest filings"])),
      },
    },
  ]);
}

async function main(): Promise<void> {
  const live = process.argv.includes("--live");
  const universe = loadUniverse(join(REPO_ROOT, "config/universe.json"));
  const prices = PriceStore.fromJSON(readFileSync(join(STORE_DIR, "prices.json"), "utf8"));
  const fundamentals = FundamentalStore.fromJSON(readFileSync(join(STORE_DIR, "fundamentals.json"), "utf8"));
  const { config: screenConfig, version: screenVersion } = loadScreenConfig(join(REPO_ROOT, "config/screen.json"));
  const asOf = Date.now();

  const panels: { market: "kr" | "us"; shortlist: FactorRow[]; excluded: { symbol: string; gate: string }[] }[] = [];
  for (const market of ["kr", "us"] as const) {
    const entries = market === "kr" ? universe.kr : universe.us;
    const candidates: ScreenCandidate[] = entries.map((entry) => {
      const key = { market, symbol: entry.symbol };
      const bars = prices.barsAsOf(key, asOf);
      const lastClose = bars.length ? bars[bars.length - 1]!.close : 0;
      return {
        symbol: entry.symbol,
        bars,
        fundamentals: lastClose > 0 ? fundamentals.metricsAsOf(key, asOf, lastClose) : null,
        sector: entry.sector,
      };
    });
    const result = runScreen(candidates, screenConfig, screenVersion, market);
    panels.push({ market, shortlist: result.shortlist, excluded: result.excluded });
    console.log(`${market}: shortlist [${result.shortlist.map((r) => r.symbol).join(", ")}], excluded ${result.excluded.length}`);
  }

  const survivors = panels
    .flatMap((p) => p.shortlist.map((row) => ({ market: p.market, row })))
    .sort((a, b) => b.row.mom12_1 - a.row.mom12_1)
    .slice(0, MAX_POSITIONS);
  if (survivors.length === 0) {
    throw new Error("no screen survivor in either market — cash is the designed outcome; nothing to chart. Loosen config/screen.json deliberately (registered change) if this is unexpected.");
  }

  const owner = mintCapability("owner", "human", "T3");
  const cycle = `${new Date(asOf).toISOString().slice(0, 7)} monthly`;

  // News for every survivor: fetched fresh, PIT-stored, D-analyzed — S4
  // evidence only, NEVER a screen input (the screen already ran above).
  const newsPath = join(STORE_DIR, "news.json");
  const news = existsSync(newsPath) ? NewsStore.fromJSON(readFileSync(newsPath, "utf8")) : new NewsStore();
  for (const { market, row } of survivors) {
    const name = market === "kr" ? universe.kr.find((e) => e.symbol === row.symbol)?.name : undefined;
    const query = market === "kr" ? (name ?? row.symbol) : `${row.symbol} stock`;
    try {
      news.import({ market, symbol: row.symbol }, await fetchGoogleNews(query, { lang: market === "kr" ? "ko" : "en" }));
    } catch (err) {
      console.log(`news ${market}:${row.symbol} FAILED (${err instanceof Error ? err.message : err}) — debate proceeds without headlines, gap is visible`);
    }
    // Official disclosure titles (DART list / EDGAR submissions) join the same
    // PIT store — the event radar reads 유상증자/소송/8-K directly, citable as [Actual].
    try {
      if (market === "kr") {
        const corp = universe.kr.find((e) => e.symbol === row.symbol)?.dartCorpCode;
        if (corp) news.import({ market, symbol: row.symbol }, await fetchDartDisclosures(corp));
      } else {
        const cik = universe.us.find((e) => e.symbol === row.symbol)?.cik;
        if (cik) news.import({ market, symbol: row.symbol }, await fetchEdgarDisclosures(cik));
      }
    } catch (err) {
      console.log(`disclosures ${market}:${row.symbol} FAILED (${err instanceof Error ? err.message : err}) — gap visible`);
    }
  }
  writeFileSync(newsPath, news.toJSON(), "utf8");

  // Market regime (D, T0 context) from our own stores — context only, never a gate.
  const regimes = (["kr", "us"] as const).map((market) =>
    computeRegime(prices, market, (market === "kr" ? universe.kr : universe.us).map((e) => e.symbol), asOf),
  );
  console.log(regimes.map((r) => `${r.market}: ${r.label} (breadth ${r.breadthAbove200dPct}%, med mom ${r.medianMom12Pct}%)`).join(" · "));

  // 반영율: calibrate every indicator against forward returns across ALL
  // symbols the news store has ever accumulated — the table is persisted and
  // travels with every fired signal. Insufficient samples stay UNMEASURED.
  const calibrationInputs = news.keys().map((key) => ({
    symbolKey: `${key.market}:${key.symbol}`,
    items: news.itemsAsOf(key, asOf, 365 * DAY_MS),
    bars: prices.barsAsOf(key, asOf),
  }));
  const calibration = computeCalibration(calibrationInputs, { computedAt: asOf });
  writeFileSync(join(STORE_DIR, "news-calibration.json"), JSON.stringify(calibration, null, 1), "utf8");
  const measured = calibration.indicators.filter((c) => c.status === "measured").length;
  console.log(`news calibration: ${measured}/${calibration.indicators.length} indicators measured over ${calibration.symbolsUsed} symbols`);

  // Debate + gate-checked plan for EVERY survivor.
  const built: BuiltPosition[] = [];
  for (const { market, row } of survivors) {
    const key = { market, symbol: row.symbol };
    const entryPrice = prices.lastBar(key, asOf)!.close;
    const metrics = fundamentals.metricsAsOf(key, asOf, entryPrice)!;
    const implied = computeImpliedExpectations({
      symbol: row.symbol, ts: asOf, screenVersion, wacc: WACC,
      epsToPrice: metrics.epsToPrice, bookToPrice: metrics.bookToPrice, roe: metrics.roe,
    });
    const scenarios = scenariosFor(entryPrice);
    const newsItems = news.itemsAsOf(key, asOf, NEWS_WINDOW_MS);
    const newsSignal = analyzeNews(newsItems, asOf);
    const recentFired = [...indicatorFires(news.itemsAsOf(key, asOf, 7 * DAY_MS)).values()].flatMap((s) => [...s]);
    const firedIndicators = [...new Set(recentFired)];
    const firedCalibration = calibrationFor(calibration, firedIndicators);
    const llm: LlmClient = live ? new AnthropicClient() : scriptedLlmFor(scenarios, metrics);
    const regime = regimes.find((r) => r.market === market)!;
    const evidenceText = [
      `Real PIT fundamentals: ${JSON.stringify(metrics)}`,
      `Market regime (D context, ${market.toUpperCase()}): ${regime.label} — ${regime.breadthAbove200dPct}% of ${regime.symbolsMeasured} names above 200d, median mom12 ${regime.medianMom12Pct}%`,
      `Dated news (last 30d, ${newsSignal.itemCount} items; QUANT D-signal: sentiment ${newsSignal.netSentiment.toFixed(2)} [Estimated], events ${newsSignal.events.length}):`,
      `Fired indicators (7d) with MEASURED historical reflection (cite these numbers, never an assumed effect): ${formatCalibration(firedCalibration)}`,
      ...newsItems.slice(-15).map((i) => `[${new Date(i.ts).toISOString().slice(0, 10)}] ${i.title}`),
    ].join("\n");
    const record = await runDebate(
      { symbol: row.symbol, ts: asOf, cycle, factorRow: row, implied, evidenceText, screenVersion },
      { llm, models: MODELS, personas: PERSONAS },
    );
    if (record.decision !== "propose" || !record.synthesizedDraft) continue;
    const plan = savePlan(
      {
        draft: record.synthesizedDraft, symbol: row.symbol, market, thesisId: record.debateId,
        universeVersion: universe.version, entry: { ts: asOf, price: entryPrice },
        disagreementScore: record.disagreementScore,
      },
      owner, LIMITS,
    );
    built.push({ market, row, entryPrice, implied, scenarios, record, plan, news: newsSignal, firedIndicators, newsCalibration: firedCalibration });
  }
  if (built.length === 0) throw new Error("every survivor's debate ended in PASS — cash month; nothing to chart.");

  const top = built[0]!;
  const book = new PaperBook(COSTS, { market: top.market, capital: 10_000_000 });
  book.applyTargets(
    built.filter((b) => b.market === top.market).map((b) => ({ symbol: b.row.symbol, weightPct: b.plan.entry.weightPct })),
    Object.fromEntries(built.filter((b) => b.market === top.market).map((b) => [b.row.symbol, b.entryPrice])),
    asOf,
  );

  const ledger = new Ledger(join(mkdtempSync(join(tmpdir(), "aip-real-")), "ledger.jsonl"));
  const pipeline = mintCapability("pipeline", "deterministic", "T0");
  const desk = mintCapability("debate-desk", "non-deterministic", "T1");
  const proposer = mintCapability("order-proposer", "deterministic", "T2");
  ledger.append(pipeline, "data.import", { ts: asOf, payload: { universeVersion: universe.version, symbols: universe.kr.length + universe.us.length } });
  ledger.append(pipeline, "screen.run", { ts: asOf, payload: { shortlist: survivors.map((s) => `${s.market}:${s.row.symbol}`) } });
  for (const b of built) {
    ledger.append(desk, "thesis.saved", { ts: asOf, payload: { debateId: b.record.debateId, decision: b.record.decision, live } });
    ledger.append(owner, "plan.approved", { ts: asOf, planHash: b.plan.planHash, payload: { symbol: b.row.symbol } });
    ledger.append(proposer, "proposal.emitted", { ts: asOf, planHash: b.plan.planHash, payload: { trigger: "entry" } });
    ledger.append(owner, "approval.granted", { ts: asOf, planHash: b.plan.planHash, payload: {} });
    ledger.append(proposer, "order.filled", { ts: asOf, planHash: b.plan.planHash, payload: { symbol: b.row.symbol } });
  }

  const labelOf = (market: "kr" | "us", symbol: string) => {
    const name = market === "kr" ? universe.kr.find((e) => e.symbol === symbol)?.name : undefined;
    return name ? `${symbol} ${name}` : symbol;
  };
  const positions = built.map((b) => {
    const row12 = b.plan.horizons.find((r) => r.months === 12) ?? b.plan.horizons[0]!;
    return {
      symbol: b.row.symbol,
      label: labelOf(b.market, b.row.symbol),
      market: b.market,
      sector: b.row.sector,
      entryPrice: b.entryPrice,
      weightPct: b.plan.entry.weightPct,
      stopPct: row12.stopLossPct,
      stopPrice: b.entryPrice * (1 + row12.stopLossPct / 100),
      addPct: row12.addBelowPct,
      addPrice: row12.addBelowPct !== null ? b.entryPrice * (1 + row12.addBelowPct / 100) : null,
      takePct: row12.takeProfitPct,
      takePrice: row12.takeProfitPct !== null ? b.entryPrice * (1 + row12.takeProfitPct / 100) : null,
      takeFraction: row12.takeFraction,
      /** Exact hold/add criteria for the governing 12mo row — rendered verbatim. */
      checkpoint: row12.thesisCheckpoint,
      /** Price-independent exit signal: the Bear falsifier preserved in the record. */
      exitSignal: b.record.dissent.thesis.falsifier,
      addTranchesMax: b.plan.addTranchesMax,
      disagreementScore: b.record.disagreementScore,
      planHash: b.plan.planHash,
      mom12_1: b.row.mom12_1,
      epsToPrice: b.row.epsToPrice,
      roe: b.row.roe,
      news: b.news,
      firedIndicators: b.firedIndicators,
      newsCalibration: b.newsCalibration,
    };
  });
  const paperPrices = Object.fromEntries(
    built
      .filter((candidate) => candidate.market === top.market)
      .map((candidate) => [candidate.row.symbol, candidate.entryPrice]),
  );
  const paperEquity = book.equity(paperPrices);
  const benchmarkWindowStartTs = asOf - 30 * DAY_MS;
  const benchmarkStart = prices.lastBar(
    { market: top.market, symbol: top.row.symbol },
    benchmarkWindowStartTs,
  );
  if (!benchmarkStart) {
    throw new Error("real review benchmark window is incomplete");
  }
  const reviewPositions = built
    .filter((candidate) => candidate.market === top.market)
    .map((candidate) => {
      const paperPosition = book.position(candidate.row.symbol);
      if (!paperPosition) {
        throw new Error(`paper position missing after target application: ${candidate.row.symbol}`);
      }
      const marketValue = paperPosition.qty * candidate.entryPrice;
      return {
        plan: candidate.plan,
        priceTs: asOf,
        price: candidate.entryPrice,
        marketValue,
        currentWeightPct: (marketValue / paperEquity) * 100,
        sector: candidate.row.sector,
        themes: candidate.plan.themeTags,
        fundamentalAvailable:
          fundamentals.latestAsOf(
            { market: candidate.market, symbol: candidate.row.symbol },
            asOf,
          ) !== null,
        dissentRef: `debate:${candidate.record.debateId}`,
      };
    });
  const review = presentReviewPack(
    buildConsoleReviewPack({
      asOfTs: asOf,
      benchmark: {
        id: `paper-proxy:${top.market}:${top.row.symbol}`,
        windowStartTs: benchmarkWindowStartTs,
        returnPct:
          (top.entryPrice / benchmarkStart.close - 1) * 100,
      },
      paperBookId: `paper-${top.market}`,
      paperEquity,
      policyVersion: "limits-v1",
      limits: LIMITS,
      positions: reviewPositions,
    }),
  );

  const data = {
    generatedAt: asOf,
    dataMode: live ? "real+live-debate" : "real+scripted-debate",
    symbol: top.row.symbol,
    symbolLabel: labelOf(top.market, top.row.symbol),
    market: top.market,
    entry: { ts: asOf, price: top.entryPrice, weightPct: top.plan.entry.weightPct },
    realizedVolAnnualized: top.row.realizedVol,
    priceBars: prices.barsAsOf({ market: top.market, symbol: top.row.symbol }, asOf).map((b) => ({ ts: b.ts, close: b.close })),
    plan: { planHash: top.plan.planHash, horizons: top.plan.horizons, addTranchesMax: top.plan.addTranchesMax, maxWeightPct: top.plan.maxWeightPct, themeTags: top.plan.themeTags },
    scenarios: top.scenarios,
    implied: top.implied,
    news: top.news,
    firedIndicators: top.firedIndicators,
    newsCalibration: top.newsCalibration,
    calibrationMeta: { symbolsUsed: calibration.symbolsUsed, horizonDays: calibration.horizonDays, minSamples: calibration.minSamples },
    regimes,
    positions,
    screen: {
      screenVersion,
      shortlist: panels.flatMap((p) => p.shortlist),
      excluded: panels.flatMap((p) => p.excluded),
    },
    debate: {
      decision: top.record.decision,
      disagreementScore: top.record.disagreementScore,
      rationale: top.record.rationale,
      dissent: { role: top.record.dissent.role, claim: top.record.dissent.thesis.claim, falsifier: top.record.dissent.thesis.falsifier },
      modelConfigHash: top.record.modelConfigHash,
      libraryVersion: top.record.libraryVersion,
      models: MODELS.config,
    },
    review,
    ledger: ledger.readAll(),
  };
  writeFileSync(join(REPO_ROOT, "web/data.json"), JSON.stringify(data, null, 1), "utf8");
  console.log(
    `wrote web/data.json: order sheet ${positions.length} names [${positions.map((p) => p.symbol).join(", ")}] · chart ${data.symbolLabel} · debate=${data.dataMode}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
