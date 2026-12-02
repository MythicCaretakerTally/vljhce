// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Technical factor computations (S3) — pure functions over daily bars.
 * Bar counts approximate months as 21 trading days.
 */
import type { DailyBar } from "../data/price-store";

export const TRADING_DAYS_PER_MONTH = 21;

function closeAt(bars: DailyBar[], fromEndIdx: number): number | null {
  const idx = bars.length - 1 - fromEndIdx;
  const bar = bars[idx];
  return bar ? bar.close : null;
}

/** Return over [skipMonths+lookbackMonths … skipMonths] ago — mom-12-1 is (12, 1). */
export function momentumReturn(bars: DailyBar[], lookbackMonths: number, skipMonths: number): number | null {
  const nearIdx = skipMonths * TRADING_DAYS_PER_MONTH;
  const farIdx = (lookbackMonths + skipMonths) * TRADING_DAYS_PER_MONTH;
  const near = closeAt(bars, nearIdx);
  const far = closeAt(bars, farIdx);
  return near !== null && far !== null && far > 0 ? near / far - 1 : null;
}

/** True when the last close is above the trailing `days`-day simple average. */
export function aboveTrend(bars: DailyBar[], days: number): boolean | null {
  if (bars.length < days) return null;
  const window = bars.slice(-days);
  const mean = window.reduce((s, b) => s + b.close, 0) / days;
  return bars[bars.length - 1]!.close > mean;
}

/** Annualized stdev of daily log returns over the trailing `days` window. */
export function realizedVol(bars: DailyBar[], days: number): number | null {
  if (bars.length < days + 1) return null;
  const window = bars.slice(-(days + 1));
  const rets: number[] = [];
  for (let i = 1; i < window.length; i++) {
    rets.push(Math.log(window[i]!.close / window[i - 1]!.close));
  }
  const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
  const variance = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(variance) * Math.sqrt(252);
}

/** Amihud illiquidity: mean(|daily return| / dollar volume) over the trailing window. */
export function amihudIlliquidity(bars: DailyBar[], days: number): number | null {
  if (bars.length < days + 1) return null;
  const window = bars.slice(-(days + 1));
  const terms: number[] = [];
  for (let i = 1; i < window.length; i++) {
    const prev = window[i - 1]!;
    const cur = window[i]!;
    if (cur.dollarVolume <= 0) return null; // a no-volume day makes the ratio meaningless
    terms.push(Math.abs(cur.close / prev.close - 1) / cur.dollarVolume);
  }
  return terms.reduce((s, t) => s + t, 0) / terms.length;
}

/** Mean daily dollar volume over the trailing window. */
export function trailingDollarVolume(bars: DailyBar[], days: number): number | null {
  if (bars.length < days) return null;
  const window = bars.slice(-days);
  return window.reduce((s, b) => s + b.dollarVolume, 0) / days;
}

/** Percentile rank of `value` within `population` (0 = lowest, 1 = highest). */
export function percentileRank(value: number, population: number[]): number {
  if (population.length === 0) return 0;
  const below = population.filter((v) => v < value).length;
  return below / population.length;
}
