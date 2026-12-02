// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Cost ruler (C2) — ONE friction model, used identically at proposal time and
 * fill time. The lab's slippage lesson: a validation cost model cheaper than
 * the execution cost model manufactures fake edges.
 */
import { readFileSync } from "node:fs";
import { z } from "zod";
import type { Market } from "../data/price-store";

export const costConfigSchema = z.object({
  frictionBps: z.object({ kr: z.number().min(0), us: z.number().min(0), coin: z.number().min(0) }),
});
export type CostConfig = z.infer<typeof costConfigSchema>;

export function loadCostConfig(path: string): CostConfig {
  return Object.freeze(costConfigSchema.parse(JSON.parse(readFileSync(path, "utf8"))));
}

export function frictionFor(config: CostConfig, market: Market, notional: number): number {
  return Math.abs(notional) * (config.frictionBps[market] / 10_000);
}
