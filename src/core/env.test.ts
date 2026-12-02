// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { loadDotEnv } from "./env";

const KEYS = ["AIP_TEST_A", "AIP_TEST_B", "AIP_TEST_C"];

afterEach(() => {
  for (const key of KEYS) delete process.env[key];
});

function envFile(content: string): string {
  const path = join(mkdtempSync(join(tmpdir(), "aip-env-")), ".env");
  writeFileSync(path, content, "utf8");
  return path;
}

describe("loadDotEnv", () => {
  test("loads KEY=VALUE lines, strips quotes, skips comments/blanks", () => {
    const loaded = loadDotEnv(envFile('AIP_TEST_A=hello\n# comment\n\nAIP_TEST_B="quoted value"\n'));
    expect(loaded).toEqual(["AIP_TEST_A", "AIP_TEST_B"]);
    expect(process.env.AIP_TEST_A).toBe("hello");
    expect(process.env.AIP_TEST_B).toBe("quoted value");
  });

  test("an explicit env var always wins over the file", () => {
    process.env.AIP_TEST_C = "explicit";
    const loaded = loadDotEnv(envFile("AIP_TEST_C=from-file\n"));
    expect(loaded).toEqual([]);
    expect(process.env.AIP_TEST_C).toBe("explicit");
  });

  test("a missing file is fine — adapters still fail closed downstream", () => {
    expect(loadDotEnv("/nonexistent/.env")).toEqual([]);
  });
});
