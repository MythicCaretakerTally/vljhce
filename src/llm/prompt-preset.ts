// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Per-model prompt presets (architecture adopted from senpi's builtin/prompt-preset).
 *
 * The persona SKILL.md is the SHARED CORE — identity, Required Analysis Sequence,
 * Decision Rules, Anti-Hallucination Rules live there and only there. A preset is
 * a THIN model-family tuning addendum: it carries only what is different for that
 * family, never a copy of the core. Model-family naming, not persona naming.
 *
 * senpi conventions kept:
 * - resolveModelFamily() is a cheap normalized-id matcher, most-specific first
 * - unknown models fall back to a generic preset instead of failing (the persona
 *   core carries the binding rules; tuning is an optimization, not a gate)
 * - tests assert parsed rule data / family signals, not pinned sentences
 */

export const MODEL_FAMILIES = ["claude-opus", "claude-sonnet", "claude-haiku", "gpt-5", "gemini", "generic"] as const;
export type ModelFamily = (typeof MODEL_FAMILIES)[number];

function normalizeModelId(modelId: string): string {
  return modelId.toLowerCase().replace(/\s+/g, "-");
}

/** Most-specific match first; unknown ids resolve to "generic", never throw. */
export function resolveModelFamily(modelId: string): ModelFamily {
  const id = normalizeModelId(modelId);
  if (id.includes("claude") && (id.includes("opus") || id.includes("fable") || id.includes("mythos"))) {
    return "claude-opus";
  }
  if (id.includes("claude") && id.includes("sonnet")) return "claude-sonnet";
  if (id.includes("claude") && id.includes("haiku")) return "claude-haiku";
  if (id.includes("gpt-5") || id.includes("gpt5")) return "gpt-5";
  if (id.includes("gemini")) return "gemini";
  return "generic";
}

/**
 * Family tuning blocks — ONLY what differs per family. The binding contracts
 * (number tagging, falsifier, scenario probabilities, expectation critique)
 * are in the shared task frame below, stated once.
 */
const FAMILY_TUNING: Record<ModelFamily, string> = {
  "claude-opus": [
    "Model tuning: state uncertainty explicitly rather than hedging every sentence;",
    "one clearly argued case beats an exhaustive survey. Do not pad with caveats the",
    "Decision Rules already encode.",
  ].join(" "),
  "claude-sonnet": [
    "Model tuning: follow the persona's Required Analysis Sequence in order and do not",
    "skip steps under brevity pressure. If data for a step is missing, say so and tag",
    "the gap [Assumption] — never fill it from prior knowledge.",
  ].join(" "),
  "claude-haiku": [
    "Model tuning: keep each section to its minimum complete form; if a Required",
    "Analysis Sequence step cannot be completed from the evidence provided, output",
    "INSUFFICIENT EVIDENCE for that step instead of compressing past it.",
  ].join(" "),
  "gpt-5": [
    "Model tuning: outcome-first — lead every section with its conclusion, then the",
    "evidence. Keep directives short. Restate a number's tag inline every time it is",
    "used, not only at first mention.",
  ].join(" "),
  gemini: [
    "Model tuning: cite the evidence item id next to every claim it supports;",
    "do not merge multiple filings into one paraphrased citation.",
  ].join(" "),
  generic: [
    "Model tuning: none. Follow the persona core exactly as written; when in doubt,",
    "prefer refusing a claim over estimating it.",
  ].join(" "),
};

export interface PersonaPromptInput {
  /** Full persona SKILL.md content — the shared core. */
  personaCore: string;
  /** Role frame: what this chair must produce this debate (bull case, bear case, synthesis…). */
  roleInstructions: string;
  /** Serialized evidence corpus (S3 factor table, ImpliedExpectations, filings) — PIT-filtered upstream. */
  evidence: string;
}

export interface BuiltPersonaPrompt {
  family: ModelFamily;
  prompt: string;
}

/** Binding contracts stated ONCE, shared by every family (senpi: single-sourced shared rules). */
const SHARED_TASK_FRAME = [
  "Binding contracts (violations cause the filing to be refused by the runner):",
  "- Tag every quantitative claim [Actual]/[Estimated]/[Assumption]; [Actual] requires a source ref from the evidence block.",
  "- Open with the expectationCritique: argue against the provided ImpliedExpectations number before anything else.",
  "- Provide a falsifier, a full 3/6/12/24/36mo draft plan, and a 4-case scenario set (probabilities sum to 1, tail<bear<base<bull).",
  "- Use ONLY the evidence block; no outside knowledge about this company's recent events.",
].join("\n");

export function buildPersonaPrompt(modelId: string, input: PersonaPromptInput): BuiltPersonaPrompt {
  const family = resolveModelFamily(modelId);
  const prompt = [
    input.personaCore.trim(),
    "",
    "## Task",
    input.roleInstructions.trim(),
    "",
    SHARED_TASK_FRAME,
    "",
    FAMILY_TUNING[family],
    "",
    "## Evidence",
    input.evidence.trim(),
  ].join("\n");
  return { family, prompt };
}
