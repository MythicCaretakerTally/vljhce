import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import type { Ledger } from "../core/ledger";
import type { CapabilityToken } from "../core/tiers";

const earlyStopCriterionSchema = z.enum([
  "data-integrity-breach",
  "ledger-integrity-failure",
  "policy-breach",
  "maximum-drawdown-breach",
]);

const reviewValidationContentSchema = z
  .object({
    validationId: z.string().min(1),
    policyVersion: z.string().min(1),
    registeredAtTs: z.number().int().positive(),
    paperBookId: z.string().min(1),
    benchmarkId: z.string().min(1),
    decisionRule: z.string().min(1),
    reviewCadence: z
      .object({
        type: z.literal("monthly"),
      })
      .strict(),
    turnoverLimitPct: z.number().positive().max(100),
    minimumObservationHorizonMonths: z.number().int().positive(),
    earlyStopCriteria: z.array(earlyStopCriterionSchema).min(1),
  })
  .strict()
  .transform((value) => ({
    ...value,
    earlyStopCriteria: [...new Set(value.earlyStopCriteria)].sort(),
  }));

export const reviewValidationSchema = z
  .object({
    validationId: z.string().min(1),
    policyVersion: z.string().min(1),
    registeredAtTs: z.number().int().positive(),
    paperBookId: z.string().min(1),
    benchmarkId: z.string().min(1),
    decisionRule: z.string().min(1),
    reviewCadence: z
      .object({
        type: z.literal("monthly"),
      })
      .strict(),
    turnoverLimitPct: z.number().positive().max(100),
    minimumObservationHorizonMonths: z.number().int().positive(),
    earlyStopCriteria: z.array(earlyStopCriterionSchema).min(1),
    registrationHash: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict()
  .transform((value) =>
    Object.freeze({
      ...value,
      reviewCadence: Object.freeze(value.reviewCadence),
      earlyStopCriteria: Object.freeze(
        [...new Set(value.earlyStopCriteria)].sort(),
      ),
    }),
  );

export type ReviewValidation = z.infer<typeof reviewValidationSchema>;
export type ReviewValidationInput = z.input<
  typeof reviewValidationContentSchema
>;

function hashContent(
  content: z.output<typeof reviewValidationContentSchema>,
): string {
  return createHash("sha256")
    .update(JSON.stringify(content))
    .digest("hex");
}

export function createReviewValidation(
  input: ReviewValidationInput,
): ReviewValidation {
  const content = reviewValidationContentSchema.parse(input);
  return reviewValidationSchema.parse({
    ...content,
    registrationHash: hashContent(content),
  });
}

export function verifyReviewValidation(
  candidate: ReviewValidation,
): ReviewValidation {
  const registration = reviewValidationSchema.parse(candidate);
  const { registrationHash, ...contentInput } = registration;
  const content = reviewValidationContentSchema.parse(contentInput);
  if (hashContent(content) !== registrationHash) {
    throw new Error(
      `review validation hash mismatch: ${registration.validationId}`,
    );
  }
  return registration;
}

export function loadReviewValidation(path: string): ReviewValidation {
  const raw = readFileSync(path, "utf8");
  return verifyReviewValidation(JSON.parse(raw));
}

export function recordReviewValidation(
  candidate: ReviewValidation,
  token: CapabilityToken,
  ledger: Ledger,
): void {
  const registration = verifyReviewValidation(candidate);
  ledger.append(token, "policy.changed", {
    ts: registration.registeredAtTs,
    payload: {
      classification: "review-validation",
      file: "config/review-validation.json",
      validationId: registration.validationId,
      registrationHash: registration.registrationHash,
      policyVersion: registration.policyVersion,
    },
  });
}

export function requireRecordedReviewValidation(
  candidate: ReviewValidation,
  ledger: Ledger,
): ReviewValidation {
  const registration = verifyReviewValidation(candidate);
  const recorded = ledger.readAll().some(
    (event) =>
      event.type === "policy.changed" &&
      event.tier === "T4" &&
      event.payload.classification === "review-validation" &&
      event.payload.validationId === registration.validationId &&
      event.payload.registrationHash === registration.registrationHash,
  );
  if (!recorded) {
    throw new Error(
      `review validation policy change not recorded: ${registration.validationId}:${registration.registrationHash}`,
    );
  }
  return registration;
}
