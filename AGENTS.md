# Agentic Investment Pool — dev guide

Read `docs/WORKFLOW-PLAN.md` (pipeline, constraints C1–C9, permission tiers) and
`docs/ENGINE-DESIGN.md` (components, schemas, PolicyGate) before changing anything.
They are the source of truth; code that contradicts them is a defect.

## Non-negotiables

1. **No ND component above T1.** LLM output drafts; it never proposes, approves, or executes.
   `mintCapability` enforces this at wiring time — do not work around it.
2. **Limits fail closed.** Missing/invalid config halts the stage. Never default open.
3. **Secrets never enter git.** No `.env*` files, no keys in code or fixtures.
4. **T4 is cold-path-only.** Policy/limits/model/persona changes are file edits + restart +
   a `policy.changed` ledger event — never a runtime setter.
5. **Every phase lands TDD** with the full suite green (`npm test && npm run typecheck`).

## Commit discipline (adopted from senpi's atomic-commits rule)

Commit atomically per verified increment, in this repository's conventional-commit
format (`feat:`/`fix:`/`test:`/`docs:`/`chore:`), **each commit green on its own —
never one omnibus commit at the end**. A commit that mixes two concerns, or one whose
tree does not pass `npm test && npm run typecheck`, is a defect. History is part of
the audit surface here: the ledger reconstructs decisions, git reconstructs the code
that made them.

## Model selection & per-model prompting (adopted from senpi's prompt-preset)

- Persona SKILL.md files are the **shared core prompt**; model-family tuning is a
  **thin addendum** layered on top (`src/llm/prompt-preset.ts`). Never duplicate the
  persona core inside a family tuning block.
- Model-family naming, not persona naming, for tuning files/functions.
- Which model each debate role uses lives in `config/models.json` — versioned,
  fail-closed, hash-recorded in every DebateRecord. Changing a model is a
  `policy.changed`-class registered event, same as editing a persona.

## Layout

```
config/           versioned policy inputs (limits.json, models.json) — T4 cold path
docs/             design docs (source of truth)
src/core/         tiers (capability tokens), ledger (append-only JSONL)
src/schemas/      zod schemas: plan, scenario, orders — shape only
src/policy/       PolicyGate (all hard bounds) + limits loader
src/llm/          model registry + per-model prompt presets (ND side, T1)
```
