import { createHash } from "node:crypto";
import { z } from "zod";

const timestampSchema = z.number().int().positive();
const digestSchema = z.string().regex(/^[0-9a-f]{64}$/);
const hashRefSchema = z.string().regex(/^[0-9a-f]{16,64}$/);
const hashRefListSchema = z
  .array(hashRefSchema)
  .min(1)
  .transform((values) => [...new Set(values)].sort());
const decisionSchema = z.enum(["recommend", "no-decision"]);

export const reviewTriggerSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("monthly"),
      period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    })
    .strict(),
  z
    .object({
      type: z.literal("registered-event"),
      registrationId: z.string().min(1),
      eventId: z.string().min(1),
    })
    .strict(),
]);
export type ReviewTrigger = z.infer<typeof reviewTriggerSchema>;

const provenanceSchema = z.object({
  asOfTs: timestampSchema,
  trigger: reviewTriggerSchema,
  sourceDigests: hashRefListSchema,
  configDigests: hashRefListSchema,
  planHashes: hashRefListSchema,
  benchmarkId: z.string().min(1),
  paperBookId: z.string().min(1),
  policyVersion: z.string().min(1),
});

export type ReviewIdentityInput = z.input<typeof provenanceSchema>;

export interface ReviewIdentity {
  readonly reviewId: string;
  readonly asOfTs: number;
  readonly trigger: ReviewTrigger;
  readonly sourceDigests: readonly string[];
  readonly configDigests: readonly string[];
  readonly planHashes: readonly string[];
  readonly benchmarkId: string;
  readonly paperBookId: string;
  readonly policyVersion: string;
}

export function createReviewIdentity(input: ReviewIdentityInput): ReviewIdentity {
  const parsed = provenanceSchema.parse(input);
  const canonical = {
    asOfTs: parsed.asOfTs,
    trigger: parsed.trigger,
    sourceDigests: parsed.sourceDigests,
    configDigests: parsed.configDigests,
    planHashes: parsed.planHashes,
    benchmarkId: parsed.benchmarkId,
    paperBookId: parsed.paperBookId,
    policyVersion: parsed.policyVersion,
  };
  const reviewId = createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
  Object.freeze(canonical.trigger);
  Object.freeze(canonical.sourceDigests);
  Object.freeze(canonical.configDigests);
  Object.freeze(canonical.planHashes);
  return Object.freeze({ reviewId, ...canonical });
}

export const reviewRegistrationSchema = z
  .object({
    registrationId: z.string().min(1),
    trigger: reviewTriggerSchema,
    registeredAtTs: timestampSchema,
    benchmarkId: z.string().min(1),
    paperBookId: z.string().min(1),
    policyVersion: z.string().min(1),
    decisionRule: z.string().min(1),
    earlyStopRule: z.string().min(1),
    sourceDigests: hashRefListSchema,
    configDigests: hashRefListSchema,
    planHashes: hashRefListSchema,
    registrationHash: digestSchema,
  })
  .strict();
export type ReviewRegistration = z.infer<typeof reviewRegistrationSchema>;

function requireNoDecisionReason(
  value: { decision: "recommend" | "no-decision"; noDecisionReasons: string[] },
  ctx: z.RefinementCtx,
): void {
  if (value.decision === "no-decision" && value.noDecisionReasons.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["noDecisionReasons"],
      message: "no-decision requires at least one reason",
    });
  }
}

export const holdingReviewSchema = z
  .object({
    symbol: z.string().min(1),
    market: z.enum(["kr", "us", "coin"]),
    priceTs: timestampSchema.nullable(),
    price: z.number().positive().nullable(),
    marketValue: z.number().min(0).nullable(),
    currentWeightPct: z.number().min(0).max(100).nullable(),
    freshness: z.enum(["fresh", "stale", "missing"]),
    sourceDigest: hashRefSchema,
    decision: decisionSchema,
    noDecisionReasons: z.array(z.string().min(1)),
  })
  .strict()
  .superRefine((value, ctx) => {
    requireNoDecisionReason(value, ctx);
    if (
      value.decision === "recommend" &&
      (value.freshness !== "fresh" ||
        value.priceTs === null ||
        value.price === null ||
        value.marketValue === null ||
        value.currentWeightPct === null)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["decision"],
        message: "recommendation requires a fresh, complete valuation",
      });
    }
  });
export type HoldingReview = z.infer<typeof holdingReviewSchema>;

export const strategyReviewSchema = z
  .object({
    symbol: z.string().min(1),
    planHash: hashRefSchema,
    horizonMonths: z.union([z.literal(3), z.literal(6), z.literal(12), z.literal(24), z.literal(36)]),
    checkpointStatus: z.enum(["met", "missed", "unknown"]),
    bandState: z.enum(["wait", "add", "take", "stop", "unknown"]),
    evidenceRefs: z.array(z.string().min(1)),
    decision: decisionSchema,
    noDecisionReasons: z.array(z.string().min(1)),
  })
  .strict()
  .superRefine(requireNoDecisionReason);
export type StrategyReview = z.infer<typeof strategyReviewSchema>;

export const recommendationCandidateSchema = z
  .object({
    symbol: z.string().min(1),
    direction: z.enum(["maintain", "reduce", "review-thesis", "increase"]),
    currentWeightPct: z.number().min(0).max(100).nullable(),
    minWeightPct: z.number().min(0).max(100).nullable(),
    maxWeightPct: z.number().min(0).max(100).nullable(),
    riskDirection: z.enum(["increase", "reduce"]).nullable(),
    requiresTwoKey: z.boolean(),
    reasons: z.array(z.string().min(1)).min(1),
    decision: decisionSchema,
    noDecisionReasons: z.array(z.string().min(1)),
  })
  .strict()
  .superRefine((value, ctx) => {
    requireNoDecisionReason(value, ctx);
    if (
      value.decision === "recommend" &&
      (value.currentWeightPct === null ||
        value.minWeightPct === null ||
        value.maxWeightPct === null ||
        value.minWeightPct > value.maxWeightPct)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["minWeightPct"],
        message: "recommendation requires an ordered weight range",
      });
    }
  });
export type RecommendationCandidate = z.infer<typeof recommendationCandidateSchema>;

const benchmarkReviewSchema = z
  .object({
    startTs: timestampSchema,
    endTs: timestampSchema,
    portfolioReturnPct: z.number().finite().nullable(),
    benchmarkReturnPct: z.number().finite().nullable(),
  })
  .strict()
  .refine((value) => value.startTs <= value.endTs, {
    path: ["startTs"],
    message: "benchmark window start must not exceed end",
  });

const exposureRowSchema = z
  .object({
    name: z.string().min(1),
    weightPct: z.number().min(0).max(100),
  })
  .strict();

export const portfolioReviewPackSchema = provenanceSchema
  .extend({
    artifactType: z.literal("portfolio-review-pack"),
    reviewId: digestSchema,
    packHash: digestSchema,
    registrationId: z.string().min(1),
    decision: decisionSchema,
    noDecisionReasons: z.array(z.string().min(1)),
    holdings: z.array(holdingReviewSchema),
    exposure: z
      .object({
        sectors: z.array(exposureRowSchema),
        themes: z.array(exposureRowSchema),
      })
      .strict(),
    strategies: z.array(strategyReviewSchema),
    recommendations: z.array(recommendationCandidateSchema),
    benchmark: benchmarkReviewSchema,
    evidenceRefs: z.array(z.string().min(1)),
    dissentRefs: z.array(z.string().min(1)),
    residualRisks: z.array(z.string().min(1)),
  })
  .strict()
  .superRefine((value, ctx) => {
    requireNoDecisionReason(value, ctx);
    if (
      value.decision === "recommend" &&
      (value.benchmark.portfolioReturnPct === null ||
        value.benchmark.benchmarkReturnPct === null)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["benchmark"],
        message: "recommendation pack requires complete benchmark returns",
      });
    }
  })
  .transform((value) =>
    Object.freeze({
      ...value,
      holdings: Object.freeze([...value.holdings].sort((a, b) => a.symbol.localeCompare(b.symbol))),
      exposure: Object.freeze({
        sectors: Object.freeze(
          [...value.exposure.sectors].sort((a, b) => a.name.localeCompare(b.name)),
        ),
        themes: Object.freeze(
          [...value.exposure.themes].sort((a, b) => a.name.localeCompare(b.name)),
        ),
      }),
      strategies: Object.freeze(
        [...value.strategies].sort(
          (a, b) => a.symbol.localeCompare(b.symbol) || a.horizonMonths - b.horizonMonths,
        ),
      ),
      recommendations: Object.freeze(
        [...value.recommendations].sort((a, b) => a.symbol.localeCompare(b.symbol)),
      ),
      noDecisionReasons: Object.freeze([...new Set(value.noDecisionReasons)].sort()),
      evidenceRefs: Object.freeze([...new Set(value.evidenceRefs)].sort()),
      dissentRefs: Object.freeze([...new Set(value.dissentRefs)].sort()),
      residualRisks: Object.freeze([...new Set(value.residualRisks)].sort()),
    }),
  )
  .brand<"PortfolioReviewPack">();
export type PortfolioReviewPack = z.infer<typeof portfolioReviewPackSchema>;
