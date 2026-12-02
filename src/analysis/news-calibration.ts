// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * News indicator calibration (D) — the 반영율 engine.
 *
 * For every quantitative news indicator, measure ON OUR OWN STORES how the
 * market subsequently moved when that indicator fired: forward excess return
 * (vs the symbol's unconditional baseline) and hit rate over a fixed horizon.
 * The measurement travels WITH the signal — a chair citing "negative
 * sentiment" must cite its measured reflection rate, not an assumed one.
 *
 * Discipline (the lab's paid-for lessons):
 * - insufficient samples ⇒ status "insufficient", value withheld — never a
 *   fabricated prior (the frozen-data/loose-stats lesson)
 * - calibration INFORMS the debate and the console; it never gates the
 *   screen and never sizes a position (C1)
 * - fires are indicator-days (deduped), forward returns start at the NEXT
 *   available bar — no same-day lookahead (C5)
 */
import type { DailyBar } from "../data/price-store";
import type { NewsItem } from "../data/news-store";
import { analyzeNewsQuant } from "./news-analyzer";

const DAY_MS = 24 * 60 * 60 * 1000;

export const NEWS_INDICATORS = [
  "sent-positive",   // day lexicon sentiment ≥ +0.15
  "sent-negative",   // day lexicon sentiment ≤ −0.15
  "attention-burst", // ≥ 3 items in one day
  "event-mna",
  "event-guidance",
  "event-regulatory",
  "event-offering",
  "event-earnings",
] as const;
export type NewsIndicator = (typeof NEWS_INDICATORS)[number];

export interface IndicatorCalibration {
  indicator: NewsIndicator;
  status: "measured" | "insufficient";
  samples: number;
  /** Mean forward return over the horizon after a fire, minus the unconditional baseline. */
  avgExcessFwdPct: number | null;
  /** Fraction of fires whose forward excess was positive. */
  hitRatePositive: number | null;
  horizonDays: number;
}

export interface CalibrationTable {
  computedAt: number;
  horizonDays: number;
  minSamples: number;
  symbolsUsed: number;
  indicators: IndicatorCalibration[];
}

/** Indicator-days for one symbol: which indicators fired on which UTC day. */
export function indicatorFires(items: NewsItem[]): Map<number, Set<NewsIndicator>> {
  const byDay = new Map<number, NewsItem[]>();
  for (const item of items) {
    const day = Math.floor(item.ts / DAY_MS) * DAY_MS;
    byDay.set(day, [...(byDay.get(day) ?? []), item]);
  }
  const fires = new Map<number, Set<NewsIndicator>>();
  for (const [day, dayItems] of byDay) {
    const quant = analyzeNewsQuant(dayItems, day + DAY_MS);
    const fired = new Set<NewsIndicator>();
    if (quant.netSentiment >= 0.15) fired.add("sent-positive");
    if (quant.netSentiment <= -0.15) fired.add("sent-negative");
    if (quant.itemCount >= 3) fired.add("attention-burst");
    for (const event of quant.events) {
      if (event.status !== "announced") continue; // rumor fires are tracked in qual, not calibrated
      const indicator = `event-${event.category}` as NewsIndicator;
      if ((NEWS_INDICATORS as readonly string[]).includes(indicator)) fired.add(indicator);
    }
    if (fired.size > 0) fires.set(day, fired);
  }
  return fires;
}

/** Forward return from the first bar AFTER fireDay over `horizonDays` trading days. */
function forwardReturn(bars: DailyBar[], fireDay: number, horizonDays: number): number | null {
  const startIdx = bars.findIndex((b) => b.ts > fireDay);
  if (startIdx < 0 || startIdx + horizonDays >= bars.length) return null;
  const start = bars[startIdx]!.close;
  const end = bars[startIdx + horizonDays]!.close;
  return (end / start - 1) * 100;
}

export interface CalibrationInput {
  symbolKey: string;
  items: NewsItem[];
  bars: DailyBar[];
}

export function computeCalibration(
  inputs: CalibrationInput[],
  opts: { computedAt: number; horizonDays?: number; minSamples?: number } ,
): CalibrationTable {
  const horizonDays = opts.horizonDays ?? 5;
  const minSamples = opts.minSamples ?? 8;
  const excessByIndicator = new Map<NewsIndicator, number[]>();

  for (const { items, bars } of inputs) {
    if (bars.length < horizonDays + 2 || items.length === 0) continue;
    // Unconditional baseline for THIS symbol: mean forward return over every bar.
    const all: number[] = [];
    for (const bar of bars) {
      const fwd = forwardReturn(bars, bar.ts - 1, horizonDays);
      if (fwd !== null) all.push(fwd);
    }
    if (all.length === 0) continue;
    const baseline = all.reduce((s, v) => s + v, 0) / all.length;

    for (const [day, fired] of indicatorFires(items)) {
      const fwd = forwardReturn(bars, day, horizonDays);
      if (fwd === null) continue;
      for (const indicator of fired) {
        excessByIndicator.set(indicator, [...(excessByIndicator.get(indicator) ?? []), fwd - baseline]);
      }
    }
  }

  const indicators: IndicatorCalibration[] = NEWS_INDICATORS.map((indicator) => {
    const excesses = excessByIndicator.get(indicator) ?? [];
    if (excesses.length < minSamples) {
      return { indicator, status: "insufficient", samples: excesses.length, avgExcessFwdPct: null, hitRatePositive: null, horizonDays };
    }
    const avg = excesses.reduce((s, v) => s + v, 0) / excesses.length;
    const hits = excesses.filter((v) => v > 0).length / excesses.length;
    return {
      indicator,
      status: "measured",
      samples: excesses.length,
      avgExcessFwdPct: Number(avg.toFixed(2)),
      hitRatePositive: Number(hits.toFixed(2)),
      horizonDays,
    };
  });

  return { computedAt: opts.computedAt, horizonDays, minSamples, symbolsUsed: inputs.length, indicators };
}

/** The calibration rows relevant to a symbol's currently-fired indicators. */
export function calibrationFor(table: CalibrationTable, fired: NewsIndicator[]): IndicatorCalibration[] {
  return table.indicators.filter((c) => fired.includes(c.indicator));
}
