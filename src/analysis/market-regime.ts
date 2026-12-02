/**
 * MarketRegime (D, T0 context) — computed from OUR OWN price store, no new
 * keys: per market, the fraction of universe names above their 200d average
 * (breadth) and the median 12-1 momentum. Context for the debate and the
 * console masthead ONLY — never a screen gate, never sizing (C1).
 */
import type { Market, PriceStore } from "../data/price-store";
import { aboveTrend, momentumReturn } from "../screen/factors";

export interface MarketRegime {
  market: Market;
  symbolsMeasured: number;
  breadthAbove200dPct: number;
  medianMom12Pct: number;
  label: "bull" | "bear" | "neutral";
}

export function computeRegime(prices: PriceStore, market: Market, symbols: string[], asOf: number): MarketRegime {
  let above = 0;
  const moms: number[] = [];
  let measured = 0;
  for (const symbol of symbols) {
    const bars = prices.barsAsOf({ market, symbol }, asOf);
    const trend = aboveTrend(bars, 200);
    const mom = momentumReturn(bars, 12, 1);
    if (trend === null || mom === null) continue;
    measured += 1;
    if (trend) above += 1;
    moms.push(mom);
  }
  const breadth = measured > 0 ? (above / measured) * 100 : 0;
  const sorted = [...moms].sort((a, b) => a - b);
  const median = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)]! * 100 : 0;
  const label = breadth >= 60 && median > 0 ? "bull" : breadth <= 40 && median < 0 ? "bear" : "neutral";
  return {
    market,
    symbolsMeasured: measured,
    breadthAbove200dPct: Number(breadth.toFixed(1)),
    medianMom12Pct: Number(median.toFixed(1)),
    label,
  };
}
