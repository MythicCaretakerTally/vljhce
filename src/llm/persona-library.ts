// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * PersonaLibrary (ENGINE-DESIGN §3.2) — versioned SKILL.md persona files.
 *
 * Each persona file is hash-versioned; an edit changes the version, and a
 * version change is a `policy.changed`-class registered event (it changes who
 * is arguing). Role bindings live in config/personas.json — same cold-path
 * governance as limits and models.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export interface Persona {
  personaId: string;
  /** sha256 (16 hex) of the file content — recorded in every AgentPosition. */
  personaVersion: string;
  /** Full SKILL.md content — the shared prompt core. */
  content: string;
}

const REQUIRED_SECTIONS = [
  "## Core Principles",
  "## Required Analysis Sequence",
  "## Decision Rules",
  "## Risk & Uncertainty Rules",
  "## Anti-Hallucination Rules",
] as const;

export const personaBindingSchema = z.object({
  bullChair: z.array(z.string().min(1)).min(1),
  bearChair: z.array(z.string().min(1)).min(1),
  orchestrator: z.array(z.string().min(1)).min(1),
});
export type PersonaBinding = z.infer<typeof personaBindingSchema>;
export type ChairRole = keyof PersonaBinding;

export class PersonaLibrary {
  private readonly personas = new Map<string, Persona>();
  readonly binding: PersonaBinding;
  /** Hash over all persona versions + binding — the debate records this. */
  readonly libraryVersion: string;

  constructor(personasDir: string, bindingPath: string) {
    for (const file of readdirSync(personasDir).filter((f) => f.endsWith(".md")).sort()) {
      const content = readFileSync(join(personasDir, file), "utf8");
      for (const section of REQUIRED_SECTIONS) {
        if (!content.includes(section)) {
          throw new Error(`persona ${file} is missing required section "${section}"`);
        }
      }
      const personaId = file.replace(/\.md$/, "");
      const personaVersion = createHash("sha256").update(content).digest("hex").slice(0, 16);
      this.personas.set(personaId, Object.freeze({ personaId, personaVersion, content }));
    }

    this.binding = Object.freeze(personaBindingSchema.parse(JSON.parse(readFileSync(bindingPath, "utf8"))));
    for (const role of Object.keys(this.binding) as ChairRole[]) {
      for (const id of this.binding[role]) {
        if (!this.personas.has(id)) throw new Error(`binding for ${role} references unknown persona "${id}"`);
      }
    }

    const digestInput = [...this.personas.values()].map((p) => `${p.personaId}@${p.personaVersion}`).join(",");
    this.libraryVersion = createHash("sha256")
      .update(`${digestInput}|${JSON.stringify(this.binding)}`)
      .digest("hex")
      .slice(0, 16);
  }

  get(personaId: string): Persona {
    const persona = this.personas.get(personaId);
    if (!persona) throw new Error(`unknown persona "${personaId}"`);
    return persona;
  }

  forRole(role: ChairRole): Persona[] {
    return this.binding[role].map((id) => this.get(id));
  }

  /** Combined prompt core for a chair: its personas concatenated. */
  roleCore(role: ChairRole): string {
    return this.forRole(role)
      .map((p) => p.content.trim())
      .join("\n\n---\n\n");
  }
}
