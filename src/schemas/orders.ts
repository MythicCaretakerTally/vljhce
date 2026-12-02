// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * OrderProposal (T2) and ApprovalToken (T3) — ENGINE-DESIGN §3.3.
 *
 * riskDirection is DERIVED from the trigger (and side, for band-rebalance),
 * never chosen: "reduce" ⇒ two-key and the order budget never apply — exits
 * are never delayed.
 */
import { z } from "zod";

export const ORDER_TRIGGERS = ["entry", "stop", "add", "take", "band-rebalance", "kill"] as const;
export type OrderTrigger = (typeof ORDER_TRIGGERS)[number];

export type RiskDirection = "increase" | "reduce";

export function deriveRiskDirection(trigger: OrderTrigger, side: "buy" | "sell"): RiskDirection {
  switch (trigger) {
    case "entry":
    case "add":
      return "increase";
    case "stop":
    case "take":
    case "kill":
      return "reduce";
    case "band-rebalance":
      return side === "buy" ? "increase" : "reduce";
  }
}

export const orderProposalSchema = z.object({
  proposalId: z.string().min(1),
  ts: z.number().int().positive(),
  /** Orphan proposals (no live plan) are unconstructible. */
  planHash: z.string().min(1),
  trigger: z.enum(ORDER_TRIGGERS),
  riskDirection: z.enum(["increase", "reduce"]),
  side: z.enum(["buy", "sell"]),
  symbol: z.string().min(1),
  qty: z.number().positive(),
  /** C2 — computed with the SAME ruler execution will charge. */
  expectedFrictionKrw: z.number().min(0),
  /** Monthly turnover budget remaining if executed (risk-increasing only). */
  budgetAfterPct: z.number(),
  /** Unexecuted proposals die; no standing orders. */
  expiresTs: z.number().int().positive(),
});
export type OrderProposal = z.infer<typeof orderProposalSchema>;

export const approvalTokenSchema = z.object({
  proposalId: z.string().min(1),
  approvedTs: z.number().int().positive(),
  approver: z.literal("owner"),
  /**
   * Required (≥24h later) only when riskDirection === "increase" AND
   * notional > twoKeyThresholdKrw; risk-reducing proposals are always
   * single-key, immediately executable.
   */
  secondKeyTs: z.number().int().positive().nullable(),
  /** Minted interactively; no unattended path can forge one. */
  sessionNonce: z.string().min(1),
});
export type ApprovalToken = z.infer<typeof approvalTokenSchema>;

export const TWO_KEY_MIN_GAP_MS = 24 * 60 * 60 * 1000;
