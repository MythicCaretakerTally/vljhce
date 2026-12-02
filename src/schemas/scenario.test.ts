// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import type { ScenarioSet } from "./scenario";
import { validateScenarioSet } from "./scenario";

function set(overrides: Partial<Record<string, number>> = {}): ScenarioSet {
  return [
    { case: "bull", probability: overrides.bull ?? 0.25, price12moTarget: 100_000, thesisCondition: "share gain" },
    { case: "base", probability: overrides.base ?? 0.45, price12moTarget: 80_000, thesisCondition: "steady" },
    { case: "bear", probability: overrides.bear ?? 0.2, price12moTarget: 60_000, thesisCondition: "margin squeeze" },
    { case: "tail", probability: overrides.tail ?? 0.1, price12moTarget: 40_000, thesisCondition: "demand shock" },
  ];
}

describe("validateScenarioSet", () => {
  test("a well-formed set passes", () => {
    expect(validateScenarioSet(set())).toEqual([]);
  });

  test("probabilities must sum to 1", () => {
    const bad = set({ bull: 0.5 }); // sums to 1.25
    expect(validateScenarioSet(bad).map((v) => v.rule)).toContain("probability-sum");
  });

  test("targets must be price-ordered tail < bear < base < bull", () => {
    const bad = set();
    bad[3] = { ...bad[3]!, price12moTarget: 90_000 }; // tail above base
    expect(validateScenarioSet(bad).map((v) => v.rule)).toContain("price-order");
  });

  test("duplicate cases are refused", () => {
    const bad = set();
    bad[1] = { ...bad[1]!, case: "bull" };
    expect(validateScenarioSet(bad).map((v) => v.rule)).toContain("cases");
  });
});
