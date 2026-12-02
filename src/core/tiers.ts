// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Capability tiers (ENGINE-DESIGN §5, WORKFLOW-PLAN §6).
 *
 * A tier is a capability handed to a service at wiring time, not a convention.
 * T0 read/analyze · T1 write drafts (theses, draft plans, sourced candidates) ·
 * T2 emit order proposals · T3 approve (human, interactive-only) ·
 * T4 change policy (cold path: file + restart).
 *
 * Hard rule: no ND component is ever wired above T1.
 */

export const TIERS = ["T0", "T1", "T2", "T3", "T4"] as const;
export type Tier = (typeof TIERS)[number];

const TIER_RANK: Record<Tier, number> = { T0: 0, T1: 1, T2: 2, T3: 3, T4: 4 };

export type ServiceKind = "deterministic" | "non-deterministic" | "human";

const MAX_ND_TIER: Tier = "T1";

export interface CapabilityToken {
  readonly service: string;
  readonly kind: ServiceKind;
  readonly tier: Tier;
}

/**
 * Mint a capability token at wiring time. Fails closed:
 * - an ND service above T1 is unconstructible (the "LLM never touches orders" rule)
 * - T3 can only be held by a human service
 */
export function mintCapability(service: string, kind: ServiceKind, tier: Tier): CapabilityToken {
  if (kind === "non-deterministic" && TIER_RANK[tier] > TIER_RANK[MAX_ND_TIER]) {
    throw new Error(`capability refused: ND service "${service}" may not hold ${tier} (max ${MAX_ND_TIER})`);
  }
  if (tier === "T3" && kind !== "human") {
    throw new Error(`capability refused: T3 (approval) is human-only; "${service}" is ${kind}`);
  }
  return Object.freeze({ service, kind, tier });
}

/** True when the token authorizes an action requiring `required`. */
export function hasCapability(token: CapabilityToken, required: Tier): boolean {
  return TIER_RANK[token.tier] >= TIER_RANK[required];
}

/** Throwing variant for enforcement points — fail closed, loudly. */
export function requireCapability(token: CapabilityToken, required: Tier, action: string): void {
  if (!hasCapability(token, required)) {
    throw new Error(
      `capability refused: "${token.service}" (${token.tier}) attempted ${required} action: ${action}`,
    );
  }
}
