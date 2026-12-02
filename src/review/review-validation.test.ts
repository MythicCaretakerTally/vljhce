// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { Ledger } from "../core/ledger";
import { mintCapability } from "../core/tiers";
import {
  createReviewValidation,
  loadReviewValidation,
  recordReviewValidation,
  requireRecordedReviewValidation,
} from "./review-validation";

const T0 = 1_700_000_000_000;

function ledger(): Ledger {
  return new Ledger(
    join(mkdtempSync(join(tmpdir(), "aip-review-validation-")), "ledger.jsonl"),
  );
}

function validationInput() {
  return {
    validationId: "paper-review-v1",
    policyVersion: "limits-v1",
    registeredAtTs: T0,
    paperBookId: "paper-main",
    benchmarkId: "registered-market-benchmark",
    decisionRule: "checkpoint-policy-headroom-v1",
    reviewCadence: { type: "monthly" as const },
    turnoverLimitPct: 10,
    minimumObservationHorizonMonths: 12,
    earlyStopCriteria: [
      "data-integrity-breach" as const,
      "ledger-integrity-failure" as const,
      "policy-breach" as const,
    ],
  };
}

describe("review validation registration", () => {
  test("loads the versioned paper validation criteria", () => {
    expect(
      loadReviewValidation("config/review-validation.json"),
    ).toMatchObject({
      validationId: "paper-review-v1",
      paperBookId: "paper-main",
      benchmarkId: "registered-market-benchmark",
      decisionRule: "checkpoint-policy-headroom-v1",
      reviewCadence: { type: "monthly" },
      turnoverLimitPct: 10,
      minimumObservationHorizonMonths: 12,
      earlyStopCriteria: [
        "data-integrity-breach",
        "ledger-integrity-failure",
        "maximum-drawdown-breach",
        "policy-breach",
      ],
    });
  });

  test("loads only a complete config with a matching registration hash", () => {
    const dir = mkdtempSync(join(tmpdir(), "aip-review-validation-config-"));
    const path = join(dir, "review-validation.json");
    const registration = createReviewValidation(validationInput());
    writeFileSync(path, JSON.stringify(registration), "utf8");

    expect(loadReviewValidation(path)).toEqual(registration);
    expect(registration.registrationHash).toMatch(/^[0-9a-f]{64}$/);

    writeFileSync(
      path,
      JSON.stringify({ ...registration, turnoverLimitPct: 11 }),
      "utf8",
    );
    expect(() => loadReviewValidation(path)).toThrow(
      /review validation hash mismatch/,
    );
  });

  test("fails closed for missing and incomplete config", () => {
    const dir = mkdtempSync(join(tmpdir(), "aip-review-validation-config-"));
    expect(() =>
      loadReviewValidation(join(dir, "missing.json")),
    ).toThrow();

    const path = join(dir, "review-validation.json");
    writeFileSync(path, JSON.stringify({ validationId: "incomplete" }), "utf8");
    expect(() => loadReviewValidation(path)).toThrow();
  });

  test("requires T4 to record the policy change", () => {
    const audit = ledger();
    const registration = createReviewValidation(validationInput());

    expect(() =>
      recordReviewValidation(
        registration,
        mintCapability("review-reader", "deterministic", "T1"),
        audit,
      ),
    ).toThrow(/capability refused/);
    expect(audit.readAll()).toEqual([]);

    recordReviewValidation(
      registration,
      mintCapability("policy-owner", "human", "T4"),
      audit,
    );
    expect(audit.readAll()).toMatchObject([
      {
        type: "policy.changed",
        tier: "T4",
        payload: {
          classification: "review-validation",
          validationId: registration.validationId,
          registrationHash: registration.registrationHash,
        },
      },
    ]);
  });

  test("refuses an unrecorded hash before paper validation", () => {
    const audit = ledger();
    const registration = createReviewValidation(validationInput());

    expect(() =>
      requireRecordedReviewValidation(registration, audit),
    ).toThrow(/review validation policy change not recorded/);

    recordReviewValidation(
      registration,
      mintCapability("policy-owner", "human", "T4"),
      audit,
    );
    expect(
      requireRecordedReviewValidation(registration, audit),
    ).toEqual(registration);

    const changed = createReviewValidation({
      ...validationInput(),
      registeredAtTs: T0 + 1,
      turnoverLimitPct: 8,
    });
    expect(() =>
      requireRecordedReviewValidation(changed, audit),
    ).toThrow(/review validation policy change not recorded/);
  });
});
