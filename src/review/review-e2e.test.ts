// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { Ledger } from "../core/ledger";
import { mintCapability } from "../core/tiers";
import { FundamentalStore } from "../data/fundamental-store";
import { PriceStore } from "../data/price-store";
import { PaperBook } from "../exec/paper-book";
import type { BookState } from "../exec/paper-book";
import { loadLimits } from "../policy/limits";
import { HORIZON_MONTHS } from "../schemas/plan";
import type { HorizonPlan } from "../schemas/plan";
import { reviewPlanCheckpoints } from "./plan-review";
import { buildPortfolioSnapshot } from "./portfolio-snapshot";
import { deriveRecommendation } from "./recommendation-engine";
import {
  assembleReviewPack,
  recordReviewCompletion,
} from "./review-pack";
import {
  createReviewRegistration,
  recordReviewRegistration,
} from "./review-registration";
import { presentReviewPack } from "./review-presentation";
import {
  loadReviewValidation,
  recordReviewValidation,
  requireRecordedReviewValidation,
} from "./review-validation";

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_700_000_000_000;
const AS_OF = T0 + 90 * DAY;
const SOURCE_DIGEST = "a".repeat(64);
const PLAN_HASH = "b".repeat(16);
const STOCK = { market: "kr" as const, symbol: "005930" };
const BENCHMARK = { market: "kr" as const, symbol: "KOSPI200" };

const book: BookState = {
  market: "kr",
  cash: 945,
  positions: [{ symbol: STOCK.symbol, qty: 0.5, basisPrice: 100 }],
  bookIndex: 1,
  benchIndex: 1,
  lastEquity: 1_000,
  lastBench: 100,
  cumulativeFriction: 0,
  stoppedAt: null,
  stopReason: null,
};

function plan(): HorizonPlan {
  return {
    symbol: STOCK.symbol,
    market: STOCK.market,
    planHash: PLAN_HASH,
    thesisId: "thesis-fixture",
    universeVersion: "universe-fixture",
    entry: { ts: T0, price: 100, weightPct: 5 },
    horizons: HORIZON_MONTHS.map((months) => ({
      months,
      stopLossPct: -20,
      addBelowPct: -10,
      waitBand: [-5, 15],
      takeProfitPct: 25,
      takeFraction: 0.5,
      thesisCheckpoint: `checkpoint-${months}`,
      ...(months === 36 ? { terminalReview: true } : {}),
    })),
    addTranchesMax: 2,
    maxWeightPct: 8,
    themeTags: ["semiconductor"],
    createdBy: "human",
    approvedTs: T0,
  };
}

describe("portfolio review fixture E2E", () => {
  test("produces a human-readable audit pack without execution", () => {
    const executionSpy = vi.spyOn(PaperBook.prototype, "applyTargets");
    const audit = new Ledger(
      join(mkdtempSync(join(tmpdir(), "aip-review-e2e-")), "ledger.jsonl"),
    );
    const policyOwner = mintCapability("policy-owner", "human", "T4");
    const reviewer = mintCapability(
      "review-engine",
      "deterministic",
      "T1",
    );
    const validation = loadReviewValidation(
      "config/review-validation.json",
    );
    recordReviewValidation(validation, policyOwner, audit);
    requireRecordedReviewValidation(validation, audit);

    const registration = createReviewRegistration({
      registrationId: "fixture-monthly-review",
      trigger: { type: "monthly", period: "2024-02" },
      registeredAtTs: T0 - 1,
      benchmarkId: "kospi-200",
      paperBookId: validation.paperBookId,
      policyVersion: validation.policyVersion,
      decisionRule: validation.decisionRule,
      earlyStopRule: validation.earlyStopCriteria.join("|"),
      sourceDigests: [SOURCE_DIGEST],
      configDigests: [validation.registrationHash],
      planHashes: [PLAN_HASH],
    });
    recordReviewRegistration(registration, policyOwner, audit);

    const prices = new PriceStore();
    prices.importSeries(STOCK, [
      { ts: T0, close: 100, dollarVolume: 1_000_000 },
      { ts: AS_OF, close: 110, dollarVolume: 1_100_000 },
    ]);
    prices.importSeries(BENCHMARK, [
      { ts: T0, close: 100, dollarVolume: 2_000_000 },
      { ts: AS_OF, close: 105, dollarVolume: 2_100_000 },
    ]);
    const fundamentals = new FundamentalStore();
    fundamentals.import(STOCK, [
      {
        fiscalDate: T0 - 365 * DAY,
        availabilityTs: T0 - DAY,
        eps: 10,
        bookValuePerShare: 50,
        netIncome: 100,
        totalEquity: 1_000,
        totalAssets: 2_000,
        operatingCashFlow: 120,
        operatingIncome: 130,
        interestExpense: 10,
        sharesOutstanding: 100,
        revenue: 1_000,
      },
    ]);

    const fixturePlan = plan();
    const snapshot = buildPortfolioSnapshot({
      asOfTs: AS_OF,
      maxPriceAgeMs: DAY,
      sourceDigest: SOURCE_DIGEST,
      paperBookId: validation.paperBookId,
      book,
      prices,
      fundamentals,
      benchmark: {
        id: registration.benchmarkId,
        key: BENCHMARK,
        windowStartTs: T0,
      },
      equityHistory: [{ ts: T0, equity: 1_000 }],
      classifications: {
        [STOCK.symbol]: {
          sector: "technology",
          themes: fixturePlan.themeTags,
        },
      },
      plans: [fixturePlan],
    });
    const planReview = reviewPlanCheckpoints({
      plan: fixturePlan,
      asOfTs: AS_OF,
      currentReturnPct: 10,
      addsUsed: 0,
      checkpointEvidence: {
        3: { status: "met", evidenceRef: "filing:fixture-q1" },
      },
    });
    const recommendation = deriveRecommendation({
      snapshot,
      planReview,
      plan: fixturePlan,
      registration,
      limits: loadLimits("config/limits.json"),
      turnoverUsedPct: 0,
      disagreementWeightCapPct: 8,
      factorTiltExposurePct: 0,
      configDigest: validation.registrationHash,
      policyVersion: validation.policyVersion,
    });
    const pack = assembleReviewPack({
      registration,
      snapshot,
      planReviews: [planReview],
      recommendations: [recommendation],
      evidenceRefs: ["filing:fixture-q1"],
      dissentRefs: ["debate:fixture"],
      residualRisks: [
        "paper-only",
        "manual-human-approval",
        "no-automatic-live-adapter",
        "insufficient-observation-horizon",
      ],
    });
    recordReviewCompletion(pack, reviewer, audit);
    const presentation = presentReviewPack(pack);

    expect(presentation).toMatchObject({
      artifactType: "portfolio-review-pack",
      evidenceDate: "2024-02-12",
      humanReviewRequired: true,
      provenance: {
        sourceDigests: [SOURCE_DIGEST],
        planHashes: [PLAN_HASH],
      },
      benchmark: {
        windowStartDate: "2023-11-14",
        windowEndDate: "2024-02-12",
      },
    });
    expect(presentation.residualRisks).toEqual([
      "insufficient-observation-horizon",
      "manual-human-approval",
      "no-automatic-live-adapter",
      "paper-only",
    ]);
    expect(executionSpy).not.toHaveBeenCalled();
    expect(audit.readAll().map((event) => event.type)).toEqual([
      "policy.changed",
      "review.registered",
      "review.completed",
    ]);
  });
});
