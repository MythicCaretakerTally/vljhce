// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * ApprovalDesk (S7, HUMAN, T3) — the only gate that releases capital.
 *
 * A session nonce is minted from a HUMAN T3 capability token; deterministic
 * services and unattended jobs have no mint path by construction. Two-phase
 * approval: firstKey → (secondKey for large risk-increasing) → assertExecutable
 * runs the PolicyGate rules before anything fills.
 */
import { randomBytes } from "node:crypto";
import type { CapabilityToken } from "../core/tiers";
import { requireCapability } from "../core/tiers";
import type { ApprovalToken, OrderProposal } from "../schemas/orders";
import type { Limits } from "../policy/limits";
import { refuseIfViolated, validateApproval } from "../policy/policy-gate";

export class ApprovalDesk {
  private readonly sessionNonce: string;

  constructor(private readonly owner: CapabilityToken) {
    requireCapability(owner, "T3", "open an approval session");
    if (owner.kind !== "human") throw new Error("approval desk refused: T3 sessions are human-only");
    this.sessionNonce = randomBytes(16).toString("hex");
  }

  /** First key. For small or risk-reducing proposals this alone is executable. */
  firstKey(proposal: OrderProposal, ts: number): ApprovalToken {
    return {
      proposalId: proposal.proposalId,
      approvedTs: ts,
      approver: "owner",
      secondKeyTs: null,
      sessionNonce: this.sessionNonce,
    };
  }

  /** Second key, ≥24h later, for large risk-increasing proposals. */
  secondKey(token: ApprovalToken, ts: number): ApprovalToken {
    if (token.sessionNonce !== this.sessionNonce) {
      throw new Error("second key refused: token from a different session");
    }
    return { ...token, secondKeyTs: ts };
  }

  /** The executor's precondition — PolicyGate decides, the desk enforces. */
  assertExecutable(proposal: OrderProposal, token: ApprovalToken, notionalKrw: number, limits: Limits): void {
    if (token.sessionNonce !== this.sessionNonce) {
      throw new Error("execution refused: approval token from a different session");
    }
    refuseIfViolated(validateApproval(proposal, token, notionalKrw, limits), `approval of ${proposal.proposalId}`);
  }
}
