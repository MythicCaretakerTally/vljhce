// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Model selection per debate role (adopted from senpi's prompt-preset settings
 * pattern: explicit override + "auto" resolution, model-family naming).
 *
 * Which model argues each role is POLICY, not a runtime knob: it loads from a
 * versioned config file, fail-closed, and its hash is recorded in every
 * DebateRecord — swapping a model is a `policy.changed`-class registered event,
 * exactly like editing a persona.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";

export const DEBATE_ROLES = ["bullChair", "bearChair", "orchestrator", "researchAgent"] as const;
export type DebateRole = (typeof DEBATE_ROLES)[number];

export const modelConfigSchema = z.object({
  bullChair: z.string().min(1),
  bearChair: z.string().min(1),
  orchestrator: z.string().min(1),
  researchAgent: z.string().min(1),
});
export type ModelConfig = z.infer<typeof modelConfigSchema>;

export interface ModelRegistry {
  readonly config: ModelConfig;
  /** sha256 of the canonical config — recorded in every DebateRecord. */
  readonly configHash: string;
  modelFor(role: DebateRole): string;
}

/** Fail-closed loader: a missing/invalid models file halts the ND layer. */
export function loadModelRegistry(path: string): ModelRegistry {
  const raw = readFileSync(path, "utf8");
  const config = Object.freeze(modelConfigSchema.parse(JSON.parse(raw)));
  const configHash = createHash("sha256").update(JSON.stringify(config)).digest("hex").slice(0, 16);
  return Object.freeze({
    config,
    configHash,
    modelFor: (role: DebateRole) => config[role],
  });
}
