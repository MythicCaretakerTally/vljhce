// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, test } from "vitest";
import type { TargetWeight } from "../exec/paper-book";
import {
  approvalTokenSchema,
  orderProposalSchema,
} from "../schemas/orders";
import type { OrderProposal } from "../schemas/orders";
import { portfolioReviewPackSchema } from "./review-schemas";
import type { PortfolioReviewPack } from "./review-schemas";

const T0 = 1_700_000_000_000;
const REVIEW_ID = "a".repeat(64);
const SOURCE_HASH = "b".repeat(64);
const CONFIG_HASH = "c".repeat(16);
const PLAN_HASH = "d".repeat(16);

function reviewPack(): PortfolioReviewPack {
  return portfolioReviewPackSchema.parse({
    artifactType: "portfolio-review-pack",
    reviewId: REVIEW_ID,
    packHash: "e".repeat(64),
    registrationId: "monthly-main",
    asOfTs: T0,
    trigger: { type: "monthly", period: "2026-08" },
    sourceDigests: [SOURCE_HASH],
    configDigests: [CONFIG_HASH],
    planHashes: [PLAN_HASH],
    benchmarkId: "kospi-200",
    paperBookId: "paper-main",
    policyVersion: "limits-v1",
    decision: "recommend",
    noDecisionReasons: [],
    holdings: [
      {
        symbol: "005930",
        market: "kr",
        priceTs: T0,
        price: 100,
        marketValue: 5_000_000,
        currentWeightPct: 5,
        freshness: "fresh",
        sourceDigest: SOURCE_HASH,
        decision: "recommend",
        noDecisionReasons: [],
      },
    ],
    exposure: {
      sectors: [{ name: "technology", weightPct: 5 }],
      themes: [{ name: "semiconductor", weightPct: 5 }],
    },
    strategies: [
      {
        symbol: "005930",
        planHash: PLAN_HASH,
        horizonMonths: 12,
        checkpointStatus: "met",
        bandState: "wait",
        evidenceRefs: ["filing:fy"],
        decision: "recommend",
        noDecisionReasons: [],
      },
    ],
    recommendations: [
      {
        symbol: "005930",
        direction: "maintain",
        currentWeightPct: 5,
        minWeightPct: 5,
        maxWeightPct: 5,
        riskDirection: null,
        requiresTwoKey: false,
        reasons: ["within registered bounds"],
        decision: "recommend",
        noDecisionReasons: [],
      },
    ],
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
}

describe("review execution boundary", () => {
  test("brands review packs with a fixed read-only artifact discriminator", () => {
    const pack = reviewPack();
    expect(pack.artifactType).toBe("portfolio-review-pack");
    expect(Object.isFrozen(pack)).toBe(true);
    expectTypeOf(pack).not.toMatchTypeOf<OrderProposal>();
    expectTypeOf(pack).not.toMatchTypeOf<TargetWeight[]>();
  });

  test("review packs cannot parse as proposals or approval tokens", () => {
    const pack = reviewPack();
    expect(orderProposalSchema.safeParse(pack).success).toBe(false);
    expect(approvalTokenSchema.safeParse(pack).success).toBe(false);
  });

  test("review production modules contain no mutation or approval imports", () => {
    const directory = new URL(".", import.meta.url);
    const productionFiles = readdirSync(directory)
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
      .sort();
    const violations = productionFiles.flatMap((name) => {
      const source = readFileSync(new URL(name, directory), "utf8");
      return [
        source.includes("applyTargets(") ? `${name}:applyTargets` : null,
        source.includes("../orders/approval-desk") ? `${name}:approval-desk` : null,
        source.includes("../schemas/orders") ? `${name}:order-schema` : null,
      ].filter((value): value is string => value !== null);
    });

    expect(violations).toEqual([]);
  });
});
