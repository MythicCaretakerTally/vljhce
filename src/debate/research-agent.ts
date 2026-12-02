// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * ResearchAgent (S2.5, ND, T1) — ENGINE-DESIGN §3.5.
 *
 * Asks a narrower question than "what's a good investment": what does the
 * mechanical scan structurally miss, and why would it clear S3 if screened.
 * Output is {symbol, rationale} pairs and NOTHING else — a sourced candidate
 * re-enters at S3 and faces the same screens as any universe member. No
 * bypass path exists by construction.
 */
import { z } from "zod";
import type { LlmClient } from "./debate-desk";
import { buildPersonaPrompt } from "../llm/prompt-preset";
import type { ModelRegistry } from "../llm/model-registry";

export const researchProposalSchema = z.array(
  z.object({ symbol: z.string().min(1), rationale: z.string().min(1) }),
);
export type ResearchProposal = z.infer<typeof researchProposalSchema>;

export async function proposeCandidates(
  input: { universeSymbols: string[]; marketContext: string; ts: number },
  deps: { llm: LlmClient; models: ModelRegistry },
): Promise<ResearchProposal> {
  const modelId = deps.models.modelFor("researchAgent");
  const { prompt } = buildPersonaPrompt(modelId, {
    personaCore:
      "# Role: Research sourcing\nYou source candidates the mechanical scan structurally misses. " +
      "You cannot mark anything investable — every proposal still faces the full S3 screen.",
    roleInstructions:
      "For each candidate: why would it CLEAR the S3 screen if screened (momentum agreement, quality, relative cheapness)? " +
      "Only symbols from the provided universe. Return ONLY JSON: [{symbol, rationale}]. Empty array is a valid answer.",
    evidence: `## Universe\n${JSON.stringify(input.universeSymbols)}\n\n## Market context\n${input.marketContext}`,
  });
  const raw = await deps.llm.complete({ model: modelId, prompt });
  const proposals = researchProposalSchema.parse(JSON.parse(raw));
  const universe = new Set(input.universeSymbols);
  return proposals.filter((p) => universe.has(p.symbol));
}
