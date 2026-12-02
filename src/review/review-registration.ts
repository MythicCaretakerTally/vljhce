// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Ledger } from "../core/ledger";
import type { CapabilityToken } from "../core/tiers";
import {
  reviewRegistrationSchema,
  reviewTriggerSchema,
} from "./review-schemas";
import type {
  ReviewRegistration,
  ReviewTrigger,
} from "./review-schemas";

const reviewRegistrationInputSchema = reviewRegistrationSchema.omit({
  registrationHash: true,
});
export type ReviewRegistrationInput = z.input<typeof reviewRegistrationInputSchema>;

function hashRegistrationContent(content: z.output<typeof reviewRegistrationInputSchema>): string {
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

export function createReviewRegistration(input: ReviewRegistrationInput): ReviewRegistration {
  const parsed = reviewRegistrationInputSchema.parse(input);
  const registrationHash = hashRegistrationContent(parsed);
  return Object.freeze(reviewRegistrationSchema.parse({ ...parsed, registrationHash }));
}

export function verifyReviewRegistration(candidate: ReviewRegistration): ReviewRegistration {
  const registration = reviewRegistrationSchema.parse(candidate);
  const { registrationHash, ...content } = registration;
  if (hashRegistrationContent(content) !== registrationHash) {
    throw new Error(`review registration hash mismatch: ${registration.registrationId}`);
  }
  return Object.freeze(registration);
}

export function recordReviewRegistration(
  candidate: ReviewRegistration,
  token: CapabilityToken,
  ledger: Ledger,
): void {
  const registration = verifyReviewRegistration(candidate);
  ledger.append(token, "review.registered", {
    ts: registration.registeredAtTs,
    payload: {
      registrationId: registration.registrationId,
      registrationHash: registration.registrationHash,
      trigger: registration.trigger,
      benchmarkId: registration.benchmarkId,
      policyVersion: registration.policyVersion,
    },
  });
}

function triggerKey(trigger: ReviewTrigger): string {
  switch (trigger.type) {
    case "monthly":
      return `monthly:${trigger.period}`;
    case "registered-event":
      return `registered-event:${trigger.registrationId}:${trigger.eventId}`;
  }
}

export class ReviewRegistry {
  private readonly byId = new Map<string, ReviewRegistration>();
  private readonly byTrigger = new Map<string, ReviewRegistration>();

  constructor(registrations: readonly ReviewRegistration[] = []) {
    for (const candidate of registrations) {
      const registration = verifyReviewRegistration(candidate);
      const existing = this.byId.get(registration.registrationId);
      if (existing) {
        if (existing.registrationHash !== registration.registrationHash) {
          throw new Error(
            `registration id collision: ${registration.registrationId} has different content hashes`,
          );
        }
        continue;
      }

      const key = triggerKey(registration.trigger);
      if (this.byTrigger.has(key)) {
        throw new Error(`review trigger collision: ${key} is already registered`);
      }
      this.byId.set(registration.registrationId, registration);
      this.byTrigger.set(key, registration);
    }
  }

  requireRegistered(input: ReviewTrigger): ReviewRegistration {
    const trigger = reviewTriggerSchema.parse(input);
    const registration = this.byTrigger.get(triggerKey(trigger));
    if (!registration) {
      throw new Error(`unregistered review trigger: ${triggerKey(trigger)}`);
    }
    return registration;
  }
}
