// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { Ledger } from "./ledger";
import { mintCapability } from "./tiers";

const T0 = 1_700_000_000_000;

function tempLedger(): Ledger {
  const dir = mkdtempSync(join(tmpdir(), "aip-ledger-"));
  return new Ledger(join(dir, "ledger.jsonl"));
}

describe("ledger", () => {
  test("appends and replays events with monotone seq", () => {
    const ledger = tempLedger();
    const monitor = mintCapability("monitor-daemon", "deterministic", "T1");
    ledger.append(monitor, "monitor.trigger", { ts: T0, payload: { symbol: "005930", band: "stop" } });
    ledger.append(monitor, "watchlist.updated", { ts: T0 + 1, payload: { symbol: "005930" } });

    const events = ledger.readAll();
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.seq)).toEqual([0, 1]);
    expect(events[0]!.actor).toBe("monitor-daemon");
    expect(events[0]!.tier).toBe("T1");
  });

  test("refuses a write above the actor's capability", () => {
    const ledger = tempLedger();
    const debate = mintCapability("debate-desk", "non-deterministic", "T1");
    expect(() =>
      ledger.append(debate, "proposal.emitted", { ts: T0, payload: {} }),
    ).toThrow(/capability refused/);
    // and an ND actor can never even hold the tier that writes approvals
    expect(() =>
      ledger.append(debate, "approval.granted", { ts: T0, payload: {} }),
    ).toThrow(/capability refused/);
  });

  test("policy.changed requires T4", () => {
    const ledger = tempLedger();
    const owner = mintCapability("owner", "human", "T4");
    const approverOnly = mintCapability("owner-session", "human", "T3");
    expect(() => ledger.append(approverOnly, "policy.changed", { ts: T0, payload: {} })).toThrow(
      /capability refused/,
    );
    expect(ledger.append(owner, "policy.changed", { ts: T0, payload: { file: "limits.json" } }).seq).toBe(0);
  });

  test("a tampered ledger (removed line) fails loudly on replay", () => {
    const dir = mkdtempSync(join(tmpdir(), "aip-ledger-"));
    const path = join(dir, "ledger.jsonl");
    const ledger = new Ledger(path);
    const monitor = mintCapability("monitor-daemon", "deterministic", "T1");
    ledger.append(monitor, "monitor.trigger", { ts: T0, payload: {} });
    ledger.append(monitor, "monitor.trigger", { ts: T0 + 1, payload: {} });

    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    writeFileSync(path, `${lines[1]}\n`, "utf8"); // drop the first event
    expect(() => new Ledger(path)).toThrow(/ledger corrupted/);
  });

  test("resumes seq across restarts", () => {
    const dir = mkdtempSync(join(tmpdir(), "aip-ledger-"));
    const path = join(dir, "ledger.jsonl");
    const monitor = mintCapability("monitor-daemon", "deterministic", "T1");
    new Ledger(path).append(monitor, "monitor.trigger", { ts: T0, payload: {} });
    const reopened = new Ledger(path);
    const event = reopened.append(monitor, "monitor.trigger", { ts: T0 + 1, payload: {} });
    expect(event.seq).toBe(1);
  });
});
