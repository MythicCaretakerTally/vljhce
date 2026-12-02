// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { PersonaLibrary } from "../llm/persona-library";
import { loadModelRegistry } from "../llm/model-registry";
import { AnthropicClient } from "../llm/anthropic-client";
import { disagreementScore, runDebate } from "./debate-desk";
import type { DebateInput } from "./debate-desk";
import { fixtureFactorRow, fixtureFiling, fixtureDraftPlan, fixtureImplied, fixtureRow, ScriptedLlm } from "./fixtures";
import { proposeCandidates } from "./research-agent";

const T0 = 1_700_000_000_000;
const REPO_ROOT = new URL("../..", import.meta.url).pathname;

const personas = new PersonaLibrary(join(REPO_ROOT, "skills/personas"), join(REPO_ROOT, "config/personas.json"));

function modelsAt(dir: string) {
  const path = join(dir, "models.json");
  writeFileSync(
    path,
    JSON.stringify({
      bullChair: "claude-sonnet-5",
      bearChair: "claude-sonnet-5",
      orchestrator: "claude-opus-5",
      researchAgent: "claude-haiku-4-5",
    }),
  );
  return loadModelRegistry(path);
}
const models = modelsAt(mkdtempSync(join(tmpdir(), "aip-models-")));

function debateInput(): DebateInput {
  return {
    symbol: "005930",
    ts: T0,
    cycle: "2026-08 monthly",
    factorRow: fixtureFactorRow(),
    implied: fixtureImplied(T0),
    evidenceText: "10-K excerpt: revenue grew 9% [filed 2026-03-02]",
    screenVersion: "v-test",
  };
}

const bullFiling = fixtureFiling("propose");
const bearFiling = fixtureFiling("propose", {
  thesis: {
    claim: "growth is cyclical, not structural",
    mechanism: "downcycle compresses EPS",
    falsifier: "inventory days normalize while margins hold",
    horizonMonths: 12,
  },
  draftPlan: fixtureDraftPlan({
    entryWeightPct: 1,
    horizons: [
      fixtureRow(3, { stopLossPct: -12, addBelowPct: -8, waitBand: [-8, 10], takeProfitPct: 15 }),
      fixtureRow(6, { stopLossPct: -12, addBelowPct: -8, waitBand: [-8, 10], takeProfitPct: 15 }),
      fixtureRow(12, { stopLossPct: -12, addBelowPct: -8, waitBand: [-8, 10], takeProfitPct: 15 }),
      fixtureRow(24, { stopLossPct: -12, addBelowPct: -8, waitBand: [-8, 10], takeProfitPct: 15 }),
      fixtureRow(36, { stopLossPct: -12, addBelowPct: -8, waitBand: [-8, 10], takeProfitPct: 15 }),
    ],
  }),
});

function routes(synthesisOverride?: object) {
  const bearFalsifiers = [bearFiling.thesis.falsifier, ...bearFiling.keyRisks];
  const synthesis = {
    decision: "propose",
    synthesizedDraft: fixtureDraftPlan(),
    rationale: "Bull case survives both falsifiers on filed evidence.",
    addressedFalsifiers: Object.fromEntries(bearFalsifiers.map((f) => [f, "contradicted by the 10-K inventory table"])),
    ...synthesisOverride,
  };
  return [
    { match: (p: string) => p.includes("case FOR"), response: bullFiling },
    { match: (p: string) => p.includes("case AGAINST"), response: bearFiling },
    {
      match: (p: string) => p.includes("Attack the opponent"),
      response: { text: "the stop is too tight for the realized vol", attacks: ["stop", "falsifier"] },
    },
    { match: (p: string) => p.includes("Decide PASS or PROPOSE"), response: synthesis },
  ];
}

describe("runDebate", () => {
  test("full protocol: filings → rebuttals → synthesis, provenance stamped", async () => {
    const llm = new ScriptedLlm(routes());
    const record = await runDebate(debateInput(), { llm, models, personas });

    expect(record.decision).toBe("propose");
    expect(record.positions).toHaveLength(2);
    expect(record.rebuttals).toHaveLength(2);
    expect(record.synthesizedDraft).not.toBeNull();
    expect(record.dissent.role).toBe("bear"); // propose ⇒ the bear is the minority report
    expect(record.modelConfigHash).toBe(models.configHash);
    expect(record.libraryVersion).toBe(personas.libraryVersion);
    const bull = record.positions.find((p) => p.role === "bull")!;
    expect(bull.personaIds).toEqual(["peter-lynch", "phil-fisher"]);
    expect(bull.modelId).toBe("claude-sonnet-5");
  });

  test("isolation: filing prompts contain no opponent content; rebuttals attack the FILED artifact", async () => {
    const llm = new ScriptedLlm(routes());
    await runDebate(debateInput(), { llm, models, personas });
    const filingPrompts = llm.calls.filter((c) => /case (FOR|AGAINST)/.test(c.prompt));
    expect(filingPrompts).toHaveLength(2);
    for (const call of filingPrompts) expect(call.prompt).not.toContain("Opponent filing");
    const rebuttalPrompts = llm.calls.filter((c) => c.prompt.includes("Attack the opponent"));
    expect(rebuttalPrompts).toHaveLength(2);
    for (const call of rebuttalPrompts) expect(call.prompt).toContain("Opponent filing");
  });

  test("an [Actual] without a source is refused at filing", async () => {
    const badBull = fixtureFiling("propose", { sources: [] });
    const llm = new ScriptedLlm([{ match: (p) => p.includes("case FOR"), response: badBull }, ...routes().slice(1)]);
    await expect(runDebate(debateInput(), { llm, models, personas })).rejects.toThrow(/actual-needs-source/);
  });

  test("a synthesis that skips a Bear falsifier is refused", async () => {
    const llm = new ScriptedLlm(routes({ addressedFalsifiers: {} }));
    await expect(runDebate(debateInput(), { llm, models, personas })).rejects.toThrow(/unaddressed-falsifier/);
  });

  test("PASS decision preserves the bull as dissent and needs no falsifier table", async () => {
    const llm = new ScriptedLlm(
      routes({ decision: "pass", synthesizedDraft: null, addressedFalsifiers: {} }),
    );
    const record = await runDebate(debateInput(), { llm, models, personas });
    expect(record.decision).toBe("pass");
    expect(record.dissent.role).toBe("bull");
  });
});

describe("disagreementScore", () => {
  test("PASS on either side pins to 1.0", () => {
    expect(disagreementScore(fixtureFiling("pass"), bearFiling)).toBe(1.0);
    expect(disagreementScore(bullFiling, fixtureFiling("pass"))).toBe(1.0);
  });

  test("identical plans score 0; diverging plans score higher", () => {
    expect(disagreementScore(bullFiling, fixtureFiling("propose"))).toBe(0);
    const wide = disagreementScore(bullFiling, bearFiling);
    expect(wide).toBeGreaterThan(0);
    expect(wide).toBeLessThanOrEqual(1);
  });
});

describe("research agent", () => {
  test("filters proposals to the universe — no bypass into the pipeline", async () => {
    const llm = new ScriptedLlm([
      {
        match: () => true,
        response: [
          { symbol: "005930", rationale: "momentum crossed the band this week" },
          { symbol: "NOT-IN-UNIVERSE", rationale: "smuggled" },
        ],
      },
    ]);
    const proposals = await proposeCandidates(
      { universeSymbols: ["005930", "000660"], marketContext: "KR breadth improving", ts: T0 },
      { llm, models },
    );
    expect(proposals).toEqual([{ symbol: "005930", rationale: "momentum crossed the band this week" }]);
  });
});

describe("persona library", () => {
  test("loads six personas, versions are content hashes", () => {
    expect(personas.forRole("bullChair").map((p) => p.personaId)).toEqual(["peter-lynch", "phil-fisher"]);
    expect(personas.get("michael-burry").personaVersion).toMatch(/^[0-9a-f]{16}$/);
    expect(personas.roleCore("orchestrator")).toContain("Munger");
  });

  test("a persona missing a required section is refused", () => {
    const dir = mkdtempSync(join(tmpdir(), "aip-personas-"));
    writeFileSync(join(dir, "broken.md"), "# Persona: Broken\n## Core Principles\nnone");
    const bindingPath = join(dir, "personas.json");
    writeFileSync(bindingPath, JSON.stringify({ bullChair: ["broken"], bearChair: ["broken"], orchestrator: ["broken"] }));
    expect(() => new PersonaLibrary(dir, bindingPath)).toThrow(/missing required section/);
  });

  test("a binding to an unknown persona is refused", () => {
    const dir = mkdtempSync(join(tmpdir(), "aip-personas-"));
    const bindingPath = join(dir, "personas.json");
    writeFileSync(bindingPath, JSON.stringify({ bullChair: ["ghost"], bearChair: ["ghost"], orchestrator: ["ghost"] }));
    expect(() => new PersonaLibrary(dir, bindingPath)).toThrow(/unknown persona/);
  });
});

describe("anthropic client", () => {
  test("fails closed without an API key", () => {
    expect(() => new AnthropicClient({} as NodeJS.ProcessEnv)).toThrow(/ANTHROPIC_API_KEY/);
  });
});
