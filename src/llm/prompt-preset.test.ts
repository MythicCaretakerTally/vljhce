// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import { buildPersonaPrompt, resolveModelFamily } from "./prompt-preset";

describe("resolveModelFamily", () => {
  test("matches claude families, most specific first", () => {
    expect(resolveModelFamily("claude-opus-5")).toBe("claude-opus");
    expect(resolveModelFamily("claude-fable-5")).toBe("claude-opus");
    expect(resolveModelFamily("claude-sonnet-5")).toBe("claude-sonnet");
    expect(resolveModelFamily("claude-haiku-4-5-20251001")).toBe("claude-haiku");
  });

  test("matches gpt-5 and gemini", () => {
    expect(resolveModelFamily("gpt-5.6-sol")).toBe("gpt-5");
    expect(resolveModelFamily("gemini-3-pro")).toBe("gemini");
  });

  test("unknown ids fall back to generic, never throw", () => {
    expect(resolveModelFamily("kimi-k3")).toBe("generic");
    expect(resolveModelFamily("")).toBe("generic");
  });

  test("normalizes case and whitespace", () => {
    expect(resolveModelFamily("Claude Opus 5")).toBe("claude-opus");
  });
});

describe("buildPersonaPrompt", () => {
  const input = {
    personaCore: "# Persona: Michael Burry\nRequired Analysis Sequence: balance sheet first.",
    roleInstructions: "Build the strongest honest bear case for 005930.",
    evidence: "E/P: 0.08 [factor-table]",
  };

  test("persona core appears exactly once (thin tuning, no core duplication)", () => {
    const { prompt } = buildPersonaPrompt("claude-sonnet-5", input);
    const occurrences = prompt.split("Michael Burry").length - 1;
    expect(occurrences).toBe(1);
  });

  test("binding contracts are shared across families, stated once", () => {
    for (const model of ["claude-opus-5", "gpt-5.6", "unknown-model"]) {
      const { prompt } = buildPersonaPrompt(model, input);
      expect(prompt.split("Binding contracts").length - 1).toBe(1);
      expect(prompt).toContain("[Actual]/[Estimated]/[Assumption]");
      expect(prompt).toContain("ImpliedExpectations");
      expect(prompt).toContain("tail<bear<base<bull");
    }
  });

  test("family tuning differs by model but evidence and role are always present", () => {
    const opus = buildPersonaPrompt("claude-opus-5", input);
    const gpt = buildPersonaPrompt("gpt-5.6", input);
    expect(opus.family).toBe("claude-opus");
    expect(gpt.family).toBe("gpt-5");
    expect(opus.prompt).not.toBe(gpt.prompt);
    for (const built of [opus, gpt]) {
      expect(built.prompt).toContain(input.roleInstructions);
      expect(built.prompt).toContain(input.evidence);
    }
  });
});
