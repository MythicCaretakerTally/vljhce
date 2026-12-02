// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Append-only ledger (ENGINE-DESIGN §3.4).
 *
 * One JSONL stream, typed events, each with actor, capability tier, plan hash
 * where applicable, and pre/post state digests. The ledger must be able to
 * reproduce every decision after the fact — record the quantity acted on,
 * not just its inputs.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import type { CapabilityToken, Tier } from "./tiers";
import { requireCapability } from "./tiers";

export const LEDGER_EVENT_TYPES = [
  "data.import",
  "screen.run",
  "thesis.saved",
  "plan.approved",
  "plan.revised",
  "plan.delta",
  "proposal.emitted",
  "proposal.expired",
  "approval.granted",
  "order.filled",
  "monitor.trigger",
  "policy.changed",
  "kill.executed",
  "calibration.scored",
  "drill.kill",
  "watchlist.updated",
  "shadow.marked",
  "research.proposed",
  "review.registered",
  "review.completed",
] as const;
export type LedgerEventType = (typeof LEDGER_EVENT_TYPES)[number];

/** Minimum capability required to WRITE each event type. */
const WRITE_TIER: Record<LedgerEventType, Tier> = {
  "data.import": "T0",
  "screen.run": "T0",
  "thesis.saved": "T1",
  "plan.approved": "T3",
  "plan.revised": "T3",
  "plan.delta": "T1",
  "proposal.emitted": "T2",
  "proposal.expired": "T0",
  "approval.granted": "T3",
  "order.filled": "T2",
  "monitor.trigger": "T0",
  "policy.changed": "T4",
  "kill.executed": "T3",
  "calibration.scored": "T0",
  "drill.kill": "T3",
  "watchlist.updated": "T1",
  "shadow.marked": "T0",
  "research.proposed": "T1",
  "review.registered": "T4",
  "review.completed": "T1",
};

export const ledgerEventSchema = z.object({
  seq: z.number().int().min(0),
  ts: z.number().int().positive(),
  type: z.enum(LEDGER_EVENT_TYPES),
  actor: z.string().min(1),
  tier: z.enum(["T0", "T1", "T2", "T3", "T4"]),
  planHash: z.string().nullable(),
  payload: z.record(z.unknown()),
});
export type LedgerEvent = z.infer<typeof ledgerEventSchema>;

export class Ledger {
  private nextSeq: number;

  constructor(private readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.nextSeq = this.readAll().length;
  }

  /** Append one event. The writer's capability is checked against the event type. */
  append(
    token: CapabilityToken,
    type: LedgerEventType,
    input: { ts: number; planHash?: string | null; payload: Record<string, unknown> },
  ): LedgerEvent {
    requireCapability(token, WRITE_TIER[type], `ledger append ${type}`);
    const event: LedgerEvent = {
      seq: this.nextSeq,
      ts: input.ts,
      type,
      actor: token.service,
      tier: token.tier,
      planHash: input.planHash ?? null,
      payload: input.payload,
    };
    appendFileSync(this.path, `${JSON.stringify(event)}\n`, "utf8");
    this.nextSeq += 1;
    return event;
  }

  /** Full replay. Throws on any malformed line or sequence gap — an edited ledger is loud. */
  readAll(): LedgerEvent[] {
    if (!existsSync(this.path)) return [];
    const lines = readFileSync(this.path, "utf8").split("\n").filter(Boolean);
    return lines.map((line, i) => {
      const event = ledgerEventSchema.parse(JSON.parse(line));
      if (event.seq !== i) {
        throw new Error(`ledger corrupted: expected seq ${i}, found ${event.seq} — was a line edited or removed?`);
      }
      return event;
    });
  }
}
