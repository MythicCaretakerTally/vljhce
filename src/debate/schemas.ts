// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Debate schemas (ENGINE-DESIGN §3.2) — what a chair files and what a debate records.
 *
 * A DRAFT plan is the numeric skeleton of a HorizonPlan: no planHash, no
 * createdBy, no approval — ND may draft, only a human-owned save creates a
 * real HorizonPlan (via the plan-author factory, PolicyGate-checked).
 */
import { z } from "zod";
import { horizonRowSchema } from "../schemas/plan";
import { scenarioSetSchema } from "../schemas/scenario";

export const draftPlanSchema = z.object({
  entryWeightPct: z.number().positive(),
  addTranchesMax: z.number().int().min(0),
  maxWeightPct: z.number().positive(),
  horizons: z.array(horizonRowSchema).length(5),
  themeTags: z.array(z.string().min(1)).min(1),
});
export type DraftPlan = z.infer<typeof draftPlanSchema>;

export const thesisSchema = z.object({
  claim: z.string().min(1),
  mechanism: z.string().min(1),
  /** The observation that kills the thesis — mandatory, non-empty. */
  falsifier: z.string().min(1),
  horizonMonths: z.number().int().positive(),
});
export type Thesis = z.infer<typeof thesisSchema>;

/** What a chair's LLM must return — the runner stamps role/persona/model info. */
export const filingSchema = z.object({
  stance: z.enum(["propose", "pass"]),
  /** MANDATORY first section: argues against the provided ImpliedExpectations number. */
  expectationCritique: z.string().min(1),
  thesis: thesisSchema,
  scenarios: scenarioSetSchema,
  /** Required iff stance === "propose". */
  draftPlan: draftPlanSchema.nullable(),
  /** Every quantitative claim tagged; "actual" requires a matching source ref. */
  numberTags: z.record(z.enum(["actual", "estimated", "assumption"])),
  sources: z.array(z.object({ claim: z.string().min(1), ref: z.string().min(1) })),
  eventRadar: z.array(
    z.object({ item: z.string().min(1), status: z.enum(["rumor", "announced", "in-review"]), ref: z.string().min(1) }),
  ),
  /** Recorded, never used as a weight (C1-adjacent). */
  confidence: z.number().min(0).max(1),
  keyRisks: z.array(z.string().min(1)),
});
export type Filing = z.infer<typeof filingSchema>;

export interface AgentPosition extends Filing {
  role: "bull" | "bear";
  personaIds: string[];
  libraryVersion: string;
  modelId: string;
  impliedExpectationsRef: number;
}

export const rebuttalSchema = z.object({
  text: z.string().min(1),
  /** Named targets: stop, add level, falsifier, a specific number… */
  attacks: z.array(z.string().min(1)).min(1),
});
export type Rebuttal = z.infer<typeof rebuttalSchema> & { from: "bull" | "bear" };

/** What the orchestrator's LLM must return. */
export const synthesisSchema = z.object({
  decision: z.enum(["pass", "propose"]),
  synthesizedDraft: draftPlanSchema.nullable(),
  rationale: z.string().min(1),
  /** falsifier text → the specific evidence that defeats it. EVERY rejected Bear falsifier must appear. */
  addressedFalsifiers: z.record(z.string().min(1)),
});
export type Synthesis = z.infer<typeof synthesisSchema>;

export interface DebateRecord {
  debateId: string;
  symbol: string;
  ts: number;
  cycle: string;
  screenVersion: string;
  modelConfigHash: string;
  libraryVersion: string;
  positions: AgentPosition[];
  rebuttals: Rebuttal[];
  decision: "pass" | "propose";
  synthesizedDraft: DraftPlan | null;
  rationale: string;
  /** The losing position, verbatim — the minority report. */
  dissent: AgentPosition;
  disagreementScore: number;
}
