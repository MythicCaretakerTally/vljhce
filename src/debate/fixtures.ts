// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** Shared test fixtures for the debate layer and the E2E pipeline test. */
import type { HorizonRow } from "../schemas/plan";
import type { ScenarioSet } from "../schemas/scenario";
import type { ImpliedExpectations } from "../screen/expectation-engine";
import type { FactorRow } from "../screen/screen-engine";
import type { LlmClient } from "./debate-desk";
import type { DraftPlan, Filing } from "./schemas";

export function fixtureRow(months: HorizonRow["months"], overrides: Partial<HorizonRow> = {}): HorizonRow {
  return {
    months,
    stopLossPct: -20,
    addBelowPct: -10,
    waitBand: [-10, 15],
    takeProfitPct: 25,
    takeFraction: 0.5,
    thesisCheckpoint: "revenue grows >= 10% yoy [Actual]",
    ...overrides,
  };
}

export function fixtureDraftPlan(overrides: Partial<DraftPlan> = {}): DraftPlan {
  return {
    entryWeightPct: 2,
    addTranchesMax: 2,
    maxWeightPct: 6,
    horizons: [fixtureRow(3), fixtureRow(6), fixtureRow(12), fixtureRow(24), fixtureRow(36)],
    themeTags: ["semis"],
    ...overrides,
  };
}

export function fixtureScenarios(): ScenarioSet {
  return [
    { case: "bull", probability: 0.25, price12moTarget: 100_000, thesisCondition: "share gain materializes" },
    { case: "base", probability: 0.45, price12moTarget: 80_000, thesisCondition: "steady state" },
    { case: "bear", probability: 0.2, price12moTarget: 60_000, thesisCondition: "margin squeeze" },
    { case: "tail", probability: 0.1, price12moTarget: 40_000, thesisCondition: "demand shock" },
  ];
}

export function fixtureFiling(stance: "propose" | "pass", overrides: Partial<Filing> = {}): Filing {
  return {
    stance,
    expectationCritique: "The implied 4% growth understates the demonstrated 9% [Actual] earnings CAGR.",
    thesis: {
      claim: "market underprices persistent earnings growth",
      mechanism: "re-rating as growth persists",
      falsifier: "two consecutive filings with yoy EPS decline",
      horizonMonths: 12,
    },
    scenarios: fixtureScenarios(),
    draftPlan: stance === "propose" ? fixtureDraftPlan() : null,
    numberTags: { "earnings CAGR 9%": "actual" },
    sources: [{ claim: "earnings CAGR 9%", ref: "fundamental-history" }],
    eventRadar: [],
    confidence: 0.6,
    keyRisks: ["memory downcycle deepens"],
    ...overrides,
  };
}

export function fixtureFactorRow(symbol = "005930"): FactorRow {
  return {
    symbol,
    sector: "tech",
    mom12_1: 0.4,
    mom6_1: 0.2,
    aboveTrend: true,
    realizedVol: 0.3,
    amihud: 1e-9,
    dollarVolume: 5e9,
    epsToPrice: 0.08,
    roe: 0.14,
    roeFloor: 0.1,
    pbPercentile: 0.4,
  };
}

export function fixtureImplied(ts: number, symbol = "005930"): ImpliedExpectations {
  return {
    symbol,
    ts,
    screenVersion: "v-test",
    formulaVersion: "ri-v2",
    wacc: 0.09,
    impliedRevenueGrowthPct: 0.9,
    growthBasis: "gordon-ep",
    impliedRoeZeroGrowthPct: 10,
    impliedRoePlausible: true,
    impliedHorizonYears: 10,
    inputs: { epsToPrice: 0.08, bookToPrice: 0.9, roe: 0.12 },
  };
}

/** Scripted LLM: first matching route wins; refuses unmatched prompts loudly. */
export class ScriptedLlm implements LlmClient {
  readonly calls: { model: string; prompt: string }[] = [];
  constructor(private readonly routes: { match: (prompt: string) => boolean; response: unknown }[]) {}

  complete(input: { model: string; prompt: string }): Promise<string> {
    this.calls.push(input);
    const route = this.routes.find((r) => r.match(input.prompt));
    if (!route) return Promise.reject(new Error(`ScriptedLlm: no route for prompt: ${input.prompt.slice(0, 120)}`));
    const { response } = route;
    return Promise.resolve(typeof response === "string" ? response : JSON.stringify(response));
  }
}
