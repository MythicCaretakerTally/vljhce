/**
 * PriceStore — daily bars per (market, symbol), in-memory with JSON persistence.
 *
 * Invariants carried over from the lab's paid-for lessons (C6):
 * - imports are COVERAGE-MONOTONE: an import may extend or densify a series,
 *   never silently shrink it — a shorter candidate is refused
 * - freshness is a queryable property; consumers degrade to "no new decisions"
 *   on stale data, they never decide on old data silently
 */
import { z } from "zod";
import { upperBoundAsOf } from "./as-of";

export const dailyBarSchema = z.object({
  /** UTC ms of the session date (start of day). */
  ts: z.number().int().positive(),
  close: z.number().positive(),
  /** Traded value in the book's measurement currency. */
  dollarVolume: z.number().min(0),
});
export type DailyBar = z.infer<typeof dailyBarSchema>;

export type Market = "kr" | "us" | "coin";

export interface SeriesKey {
  market: Market;
  symbol: string;
}

function keyOf(key: SeriesKey): string {
  return `${key.market}:${key.symbol}`;
}

export class PriceStore {
  private readonly series = new Map<string, DailyBar[]>();

  /**
   * Coverage-monotone import: refuses a candidate that would lose bars the
   * store already has. Bars are merged by ts; on conflict the candidate wins
   * (a correction), but total coverage may only grow.
   */
  importSeries(key: SeriesKey, bars: DailyBar[]): void {
    const sorted = [...bars]
      .map((b) => dailyBarSchema.parse(b))
      .sort((a, b) => a.ts - b.ts);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i]!.ts === sorted[i - 1]!.ts) throw new Error(`duplicate bar ts ${sorted[i]!.ts}`);
    }
    const existing = this.series.get(keyOf(key)) ?? [];
    const merged = new Map<number, DailyBar>();
    for (const bar of existing) merged.set(bar.ts, bar);
    for (const bar of sorted) merged.set(bar.ts, bar);
    if (merged.size < existing.length) {
      throw new Error(`coverage-monotone violation for ${keyOf(key)}: ${existing.length} → ${merged.size} bars`);
    }
    this.series.set(
      keyOf(key),
      [...merged.values()].sort((a, b) => a.ts - b.ts),
    );
  }

  /** Bars up to and including asOfTs — the only read the pipeline uses (PIT by construction). */
  barsAsOf(key: SeriesKey, asOfTs: number): DailyBar[] {
    const series = this.series.get(keyOf(key)) ?? [];
    const end = upperBoundAsOf(series.length, asOfTs, (index) => series[index]?.ts ?? Number.POSITIVE_INFINITY);
    return series.slice(0, end);
  }

  lastBar(key: SeriesKey, asOfTs: number): DailyBar | null {
    const series = this.series.get(keyOf(key)) ?? [];
    const end = upperBoundAsOf(series.length, asOfTs, (index) => series[index]?.ts ?? Number.POSITIVE_INFINITY);
    return series[end - 1] ?? null;
  }

  /** True when the newest bar is within maxAgeMs of asOfTs. Missing series = stale. */
  isFresh(key: SeriesKey, asOfTs: number, maxAgeMs: number): boolean {
    const last = this.lastBar(key, asOfTs);
    return last !== null && asOfTs - last.ts <= maxAgeMs;
  }

  symbols(market: Market): string[] {
    return [...this.series.keys()]
      .filter((k) => k.startsWith(`${market}:`))
      .map((k) => k.slice(market.length + 1));
  }

  toJSON(): string {
    return JSON.stringify(Object.fromEntries(this.series));
  }

  static fromJSON(json: string): PriceStore {
    const store = new PriceStore();
    for (const [key, bars] of Object.entries(JSON.parse(json) as Record<string, DailyBar[]>)) {
      const [market, ...rest] = key.split(":");
      store.importSeries({ market: market as Market, symbol: rest.join(":") }, bars);
    }
    return store;
  }
}
