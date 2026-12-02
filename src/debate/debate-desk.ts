// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * DebateDesk (S4, ND, T1) — the fixed protocol runner (ENGINE-DESIGN §3.2).
 *
 * independent filings (isolation enforced: rebuttal inputs are the FILED
 * artifacts, never live chat) → cross-rebuttal → synthesis that must address
 * every Bear falsifier → dissent preserved verbatim → D-computed
 * disagreementScore (PASS pins to 1.0).
 *
 * The desk is wired T1: nothing it returns is executable. The LlmClient is
 * injected — tests use a scripted stub; production uses a real adapter.
 */
import type { ImpliedExpectations } from "../screen/expectation-engine";
import type { FactorRow } from "../screen/screen-engine";
import { refuseIfViolated } from "../policy/policy-gate";
import { buildPersonaPrompt } from "../llm/prompt-preset";
import type { ModelRegistry } from "../llm/model-registry";
import type { PersonaLibrary } from "../llm/persona-library";
import { validateFiling, validateSynthesis } from "./filing-rules";
import type { AgentPosition, DebateRecord, Filing, Rebuttal, Synthesis } from "./schemas";
import { filingSchema, rebuttalSchema, synthesisSchema } from "./schemas";

export interface LlmClient {
  complete(input: { model: string; prompt: string }): Promise<string>;
}

export interface DebateInput {
  symbol: string;
  ts: number;
  cycle: string;
  factorRow: FactorRow;
  implied: ImpliedExpectations;
  /** PIT-filtered evidence text (filings, dated news) assembled upstream. */
  evidenceText: string;
  screenVersion: string;
}

export interface DebateDeps {
  llm: LlmClient;
  models: ModelRegistry;
  personas: PersonaLibrary;
}

function parseJson<T>(raw: string, what: string, parse: (v: unknown) => T): T {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(`${what}: LLM output is not valid JSON`);
  }
  return parse(value);
}

function evidenceBlock(input: DebateInput): string {
  return [
    `## Factor table (S3, screenVersion ${input.screenVersion})`,
    JSON.stringify(input.factorRow),
    "",
    "## ImpliedExpectations (S3.5 — argue against THIS number)",
    JSON.stringify(input.implied),
    "",
    "## Filings & dated news (PIT-filtered)",
    input.evidenceText,
  ].join("\n");
}

const FILING_FORMAT =
  "Return ONLY a JSON object: {stance, expectationCritique, thesis:{claim,mechanism,falsifier,horizonMonths}, " +
  "scenarios:[4 cases], draftPlan|null, numberTags, sources, eventRadar, confidence, keyRisks}.";

/** Normalized distance between two draft plans; PASS on either side pins to 1.0. */
export function disagreementScore(bull: Filing, bear: Filing): number {
  if (bull.stance === "pass" || bear.stance === "pass") return 1.0;
  const bullPlan = bull.draftPlan!;
  const bearPlan = bear.draftPlan!;
  const row3 = (plan: typeof bullPlan) => plan.horizons.find((h) => h.months === 3)!;
  const row12 = (plan: typeof bullPlan) => plan.horizons.find((h) => h.months === 12)!;
  const stopGap = Math.abs(row3(bullPlan).stopLossPct - row3(bearPlan).stopLossPct) / 20;
  const takeGap = Math.abs((row12(bullPlan).takeProfitPct ?? 0) - (row12(bearPlan).takeProfitPct ?? 0)) / 50;
  const addGap = Math.abs(bullPlan.addTranchesMax - bearPlan.addTranchesMax) / 3;
  const weightGap = Math.abs(bullPlan.entryWeightPct - bearPlan.entryWeightPct) / 5;
  return Math.min(1, (stopGap + takeGap + addGap + weightGap) / 4);
}

export async function runDebate(input: DebateInput, deps: DebateDeps): Promise<DebateRecord> {
  const evidence = evidenceBlock(input);

  // Round 1 — independent filings, in isolation (same evidence, no cross-context).
  const fileAs = async (role: "bull" | "bear"): Promise<AgentPosition> => {
    const chair = role === "bull" ? "bullChair" : "bearChair";
    const modelId = deps.models.modelFor(chair);
    const { prompt } = buildPersonaPrompt(modelId, {
      personaCore: deps.personas.roleCore(chair),
      roleInstructions:
        role === "bull"
          ? `Build the strongest honest case FOR ${input.symbol}. ${FILING_FORMAT}`
          : `Build the strongest honest case AGAINST ${input.symbol}. ${FILING_FORMAT}`,
      evidence,
    });
    const raw = await deps.llm.complete({ model: modelId, prompt });
    const filing = parseJson(raw, `${role} filing`, (v) => filingSchema.parse(v));
    refuseIfViolated(validateFiling(filing), `${role} filing for ${input.symbol}`);
    return {
      ...filing,
      role,
      personaIds: deps.personas.binding[chair],
      libraryVersion: deps.personas.libraryVersion,
      modelId,
      impliedExpectationsRef: input.implied.ts,
    };
  };
  const [bull, bear] = await Promise.all([fileAs("bull"), fileAs("bear")]);

  // Round 2 — rebuttals attack the FILED artifact.
  const rebutAs = async (from: "bull" | "bear"): Promise<Rebuttal> => {
    const chair = from === "bull" ? "bullChair" : "bearChair";
    const modelId = deps.models.modelFor(chair);
    const opponent = from === "bull" ? bear : bull;
    const { prompt } = buildPersonaPrompt(modelId, {
      personaCore: deps.personas.roleCore(chair),
      roleInstructions:
        `Attack the opponent's FILED position (below) on specific numbers — entry, stop, add logic, take targets, falsifier. ` +
        `Return ONLY JSON {text, attacks:[named targets]}.\n\n## Opponent filing\n${JSON.stringify(opponent)}`,
      evidence,
    });
    const raw = await deps.llm.complete({ model: modelId, prompt });
    return { ...parseJson(raw, `${from} rebuttal`, (v) => rebuttalSchema.parse(v)), from };
  };
  const rebuttals = [await rebutAs("bull"), await rebutAs("bear")];

  // Round 3 — synthesis by the neutral orchestrator.
  const bearFalsifiers = [bear.thesis.falsifier, ...bear.keyRisks];
  const orchestratorModel = deps.models.modelFor("orchestrator");
  const { prompt: synthesisPrompt } = buildPersonaPrompt(orchestratorModel, {
    personaCore: deps.personas.roleCore("orchestrator"),
    roleInstructions:
      `Decide PASS or PROPOSE for ${input.symbol}. If PROPOSE, your rationale must address EVERY Bear falsifier listed ` +
      `below by exact text in addressedFalsifiers — silence is not a rebuttal. Return ONLY JSON ` +
      `{decision, synthesizedDraft|null, rationale, addressedFalsifiers}.` +
      `\n\n## Bear falsifiers\n${JSON.stringify(bearFalsifiers)}` +
      `\n\n## Bull filing\n${JSON.stringify(bull)}\n\n## Bear filing\n${JSON.stringify(bear)}` +
      `\n\n## Rebuttals\n${JSON.stringify(rebuttals)}`,
    evidence,
  });
  const synthesisRaw = await deps.llm.complete({ model: orchestratorModel, prompt: synthesisPrompt });
  const synthesis: Synthesis = parseJson(synthesisRaw, "synthesis", (v) => synthesisSchema.parse(v));
  refuseIfViolated(validateSynthesis(synthesis, bearFalsifiers), `synthesis for ${input.symbol}`);

  return {
    debateId: `${input.cycle}:${input.symbol}`,
    symbol: input.symbol,
    ts: input.ts,
    cycle: input.cycle,
    screenVersion: input.screenVersion,
    modelConfigHash: deps.models.configHash,
    libraryVersion: deps.personas.libraryVersion,
    positions: [bull, bear],
    rebuttals,
    decision: synthesis.decision,
    synthesizedDraft: synthesis.synthesizedDraft,
    rationale: synthesis.rationale,
    dissent: synthesis.decision === "propose" ? bear : bull,
    disagreementScore: disagreementScore(bull, bear),
  };
}
