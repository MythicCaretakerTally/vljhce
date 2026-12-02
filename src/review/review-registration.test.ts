// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { Ledger } from "../core/ledger";
import { mintCapability } from "../core/tiers";
import {
  createReviewRegistration,
  recordReviewRegistration,
  ReviewRegistry,
} from "./review-registration";

const T0 = 1_700_000_000_000;
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);

function ledger(): Ledger {
  return new Ledger(join(mkdtempSync(join(tmpdir(), "aip-review-registration-")), "ledger.jsonl"));
}

function registrationInput(benchmarkId = "kospi-200") {
  return {
    registrationId: "earnings-watch",
    trigger: {
      type: "registered-event" as const,
      registrationId: "earnings-watch",
      eventId: "005930-2026-q2",
    },
    registeredAtTs: T0,
    benchmarkId,
    paperBookId: "paper-main",
    policyVersion: "limits-v1",
    decisionRule: "checkpoint-policy-headroom-v1",
    earlyStopRule: "data-integrity-or-policy-breach",
    sourceDigests: [HASH_C, HASH_A],
    configDigests: [HASH_B],
    planHashes: [HASH_C],
  };
}

describe("review registration", () => {
  test("hashes canonical registration content", () => {
    const a = createReviewRegistration(registrationInput());
    const b = createReviewRegistration({
      ...registrationInput(),
      sourceDigests: [...registrationInput().sourceDigests].reverse(),
    });

    expect(a).toEqual(b);
    expect(a.registrationHash).toMatch(/^[0-9a-f]{64}$/);
  });

  test("requires a registered trigger before review generation", () => {
    expect(() => new ReviewRegistry().requireRegistered(registrationInput().trigger)).toThrow(
      /unregistered review trigger/,
    );

    const registry = new ReviewRegistry([createReviewRegistration(registrationInput())]);
    expect(registry.requireRegistered(registrationInput().trigger).registrationId).toBe("earnings-watch");
  });

  test("rejects a duplicate registration id with different content", () => {
    expect(() =>
      new ReviewRegistry([
        createReviewRegistration(registrationInput()),
        createReviewRegistration(registrationInput("sp-500")),
      ]),
    ).toThrow(/registration id collision/);
  });

  test("records one T4 review registration event and fails closed for T1", () => {
    const audit = ledger();
    const registration = createReviewRegistration(registrationInput());

    expect(() =>
      recordReviewRegistration(
        registration,
        mintCapability("review-reader", "deterministic", "T1"),
        audit,
      ),
    ).toThrow(/capability refused/);
    expect(audit.readAll()).toEqual([]);

    recordReviewRegistration(
      registration,
      mintCapability("policy-owner", "human", "T4"),
      audit,
    );
    expect(audit.readAll()).toMatchObject([
      {
        type: "review.registered",
        tier: "T4",
        payload: {
          registrationId: "earnings-watch",
          registrationHash: registration.registrationHash,
        },
      },
    ]);
  });
});
