import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { loadModelRegistry } from "./model-registry";

function writeConfig(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "aip-models-"));
  const path = join(dir, "models.json");
  writeFileSync(path, content, "utf8");
  return path;
}

const VALID = {
  bullChair: "claude-sonnet-5",
  bearChair: "claude-sonnet-5",
  orchestrator: "claude-opus-5",
  researchAgent: "claude-sonnet-5",
};

describe("model registry", () => {
  test("loads a valid config and resolves per role", () => {
    const registry = loadModelRegistry(writeConfig(JSON.stringify(VALID)));
    expect(registry.modelFor("orchestrator")).toBe("claude-opus-5");
    expect(registry.modelFor("bullChair")).toBe("claude-sonnet-5");
    expect(registry.configHash).toMatch(/^[0-9a-f]{16}$/);
  });

  test("fails closed on a missing file", () => {
    expect(() => loadModelRegistry("/nonexistent/models.json")).toThrow();
  });

  test("fails closed on a missing role", () => {
    const { orchestrator: _dropped, ...partial } = VALID;
    expect(() => loadModelRegistry(writeConfig(JSON.stringify(partial)))).toThrow();
  });

  test("hash changes when a model is swapped — a swap is a registered event", () => {
    const a = loadModelRegistry(writeConfig(JSON.stringify(VALID)));
    const b = loadModelRegistry(writeConfig(JSON.stringify({ ...VALID, orchestrator: "claude-fable-5" })));
    expect(a.configHash).not.toBe(b.configHash);
  });

  test("config is frozen — no runtime setter exists", () => {
    const registry = loadModelRegistry(writeConfig(JSON.stringify(VALID)));
    expect(Object.isFrozen(registry.config)).toBe(true);
  });
});
