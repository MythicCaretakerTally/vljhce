// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import { hasCapability, mintCapability, requireCapability } from "./tiers";

describe("capability tiers", () => {
  test("mints a deterministic T2 token", () => {
    const token = mintCapability("order-proposer", "deterministic", "T2");
    expect(token.tier).toBe("T2");
    expect(Object.isFrozen(token)).toBe(true);
  });

  test("refuses an ND service above T1", () => {
    expect(() => mintCapability("debate-desk", "non-deterministic", "T2")).toThrow(/ND service/);
    expect(() => mintCapability("debate-desk", "non-deterministic", "T3")).toThrow(/ND service/);
    expect(() => mintCapability("debate-desk", "non-deterministic", "T4")).toThrow(/ND service/);
  });

  test("allows ND at T0 and T1", () => {
    expect(mintCapability("research-agent", "non-deterministic", "T1").tier).toBe("T1");
    expect(mintCapability("reader", "non-deterministic", "T0").tier).toBe("T0");
  });

  test("T3 is human-only", () => {
    expect(() => mintCapability("cron-approver", "deterministic", "T3")).toThrow(/human-only/);
    expect(mintCapability("owner", "human", "T3").tier).toBe("T3");
  });

  test("higher tier satisfies lower requirement", () => {
    const owner = mintCapability("owner", "human", "T3");
    expect(hasCapability(owner, "T1")).toBe(true);
    expect(hasCapability(owner, "T4")).toBe(false);
  });

  test("requireCapability throws with actor and action named", () => {
    const monitor = mintCapability("monitor-daemon", "deterministic", "T1");
    expect(() => requireCapability(monitor, "T2", "emit proposal")).toThrow(
      /"monitor-daemon" \(T1\) attempted T2 action: emit proposal/,
    );
  });
});
