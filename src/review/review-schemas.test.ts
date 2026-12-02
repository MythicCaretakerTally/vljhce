// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import {
  createReviewIdentity,
  holdingReviewSchema,
  portfolioReviewPackSchema,
  recommendationCandidateSchema,
  reviewRegistrationSchema,
  reviewTriggerSchema,
  strategyReviewSchema,
} from "./review-schemas";

const T0 = 1_700_000_000_000;
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);

const monthlyTrigger = { type: "monthly" as const, period: "2026-08" };
const eventTrigger = {
  type: "registered-event" as const,
  registrationId: "earnings-watch",
  eventId: "005930-2026-q2",
};

describe("review trigger contracts", () => {
  test("accepts monthly and pre-registered event triggers", () => {
    expect(reviewTriggerSchema.parse(monthlyTrigger)).toEqual(monthlyTrigger);
    expect(reviewTriggerSchema.parse(eventTrigger)).toEqual(eventTrigger);
  });

  test("rejects unknown or unregistered trigger shapes", () => {
    expect(() => reviewTriggerSchema.parse({ type: "ad-hoc", reason: "operator whim" })).toThrow();
    expect(() => reviewTriggerSchema.parse({ type: "registered-event", eventId: "missing-registration" })).toThrow();
  });
});

describe("review identity", () => {
  test("canonicalizes hashes and is stable across input ordering", () => {
    const base = {
      asOfTs: T0,
      trigger: monthlyTrigger,
      sourceDigests: [HASH_C, HASH_A],
      configDigests: [HASH_B, HASH_A],
      planHashes: [HASH_C, HASH_B],
      benchmarkId: "kospi-200",
      paperBookId: "paper-main",
      policyVersion: "limits-v1",
    };

    const a = createReviewIdentity(base);
    const b = createReviewIdentity({
      ...base,
      sourceDigests: [...base.sourceDigests].reverse(),
      configDigests: [...base.configDigests].reverse(),
      planHashes: [...base.planHashes].reverse(),
    });

    expect(a).toEqual(b);
    expect(a.reviewId).toMatch(/^[0-9a-f]{64}$/);
    expect(a.sourceDigests).toEqual([HASH_A, HASH_C]);
    expect(Object.isFrozen(a)).toBe(true);
  });
});

describe("review artifact schemas", () => {
  test("require explicit decisions and deterministic provenance", () => {
    const registration = reviewRegistrationSchema.parse({
      registrationId: "monthly-main",
      trigger: monthlyTrigger,
      registeredAtTs: T0 - 1,
      benchmarkId: "kospi-200",
      paperBookId: "paper-main",
      policyVersion: "limits-v1",
      decisionRule: "checkpoint-policy-headroom-v1",
      earlyStopRule: "data-integrity-or-policy-breach",
      sourceDigests: [HASH_A],
      configDigests: [HASH_B],
      planHashes: [HASH_C],
      registrationHash: HASH_A,
    });
    expect(registration.registrationId).toBe("monthly-main");

    expect(() =>
      holdingReviewSchema.parse({
        symbol: "005930",
        market: "kr",
        priceTs: T0,
        price: 70_000,
        marketValue: 7_000_000,
        currentWeightPct: 7,
        freshness: "fresh",
        sourceDigest: HASH_A,
        noDecisionReasons: [],
      }),
    ).toThrow();
  });

  test("sorts pack rows canonically without changing recommendation fields", () => {
    const identity = createReviewIdentity({
      asOfTs: T0,
      trigger: monthlyTrigger,
      sourceDigests: [HASH_A],
      configDigests: [HASH_B],
      planHashes: [HASH_C],
      benchmarkId: "kospi-200",
      paperBookId: "paper-main",
      policyVersion: "limits-v1",
    });
    const holding = (symbol: string) =>
      holdingReviewSchema.parse({
        symbol,
        market: "kr",
        priceTs: T0,
        price: 70_000,
        marketValue: 7_000_000,
        currentWeightPct: 7,
        freshness: "fresh",
        sourceDigest: HASH_A,
        decision: "recommend",
        noDecisionReasons: [],
      });
    const strategy = (symbol: string) =>
      strategyReviewSchema.parse({
        symbol,
        planHash: HASH_C,
        horizonMonths: 12,
        checkpointStatus: "met",
        bandState: "wait",
        evidenceRefs: ["filing:2025"],
        decision: "recommend",
        noDecisionReasons: [],
      });
    const recommendation = (symbol: string) =>
      recommendationCandidateSchema.parse({
        symbol,
        direction: "maintain",
        currentWeightPct: 7,
        minWeightPct: 7,
        maxWeightPct: 7,
        riskDirection: null,
        requiresTwoKey: false,
        reasons: ["within registered bounds"],
        decision: "recommend",
        noDecisionReasons: [],
      });

    const pack = portfolioReviewPackSchema.parse({
      ...identity,
      artifactType: "portfolio-review-pack",
      packHash: "d".repeat(64),
      registrationId: "monthly-main",
      decision: "recommend",
      noDecisionReasons: [],
      holdings: [holding("B"), holding("A")],
      exposure: {
        sectors: [{ name: "technology", weightPct: 14 }],
        themes: [{ name: "semiconductor", weightPct: 14 }],
      },
      strategies: [strategy("B"), strategy("A")],
      recommendations: [recommendation("B"), recommendation("A")],
      benchmark: {
        startTs: T0 - 30 * 24 * 60 * 60 * 1000,
        endTs: T0,
        portfolioReturnPct: 1,
        benchmarkReturnPct: 0.5,
      },
      evidenceRefs: [],
      dissentRefs: [],
      residualRisks: [],
    });

    expect(pack.holdings.map((row) => row.symbol)).toEqual(["A", "B"]);
    expect(pack.strategies.map((row) => row.symbol)).toEqual(["A", "B"]);
    expect(pack.recommendations.map((row) => row.symbol)).toEqual(["A", "B"]);
    expect(pack.recommendations[0]?.direction).toBe("maintain");
  });
});
