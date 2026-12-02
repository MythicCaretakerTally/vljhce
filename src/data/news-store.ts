// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * NewsStore — dated news items per (market, symbol), PIT by PUBLISHED time.
 *
 * C5 applies to words, not just numbers: an item is visible only from its
 * published timestamp, and undated items are refused at import — otherwise
 * the debate launders lookahead through prose. News NEVER enters the S3
 * screen (C1): it is S4 debate evidence and T0 monitor context only.
 */
import { z } from "zod";
import type { Market, SeriesKey } from "./price-store";

export const newsItemSchema = z.object({
  /** Published timestamp (UTC ms) — the PIT key. Undated items are unconstructible. */
  ts: z.number().int().positive(),
  title: z.string().min(1),
  source: z.string().min(1),
  url: z.string().min(1),
});
export type NewsItem = z.infer<typeof newsItemSchema>;

function keyOf(key: SeriesKey): string {
  return `${key.market}:${key.symbol}`;
}

export class NewsStore {
  private readonly items = new Map<string, NewsItem[]>();

  /** Merge by (ts, title); coverage only grows. */
  import(key: SeriesKey, incoming: NewsItem[]): void {
    const validated = incoming.map((i) => newsItemSchema.parse(i));
    const existing = this.items.get(keyOf(key)) ?? [];
    const merged = new Map<string, NewsItem>();
    for (const item of existing) merged.set(`${item.ts}:${item.title}`, item);
    for (const item of validated) merged.set(`${item.ts}:${item.title}`, item);
    this.items.set(
      keyOf(key),
      [...merged.values()].sort((a, b) => a.ts - b.ts),
    );
  }

  /** Items published in (asOf − windowMs, asOf] — the only read the pipeline uses. */
  itemsAsOf(key: SeriesKey, asOf: number, windowMs: number): NewsItem[] {
    return (this.items.get(keyOf(key)) ?? []).filter((i) => i.ts <= asOf && i.ts > asOf - windowMs);
  }

  keys(): SeriesKey[] {
    return [...this.items.keys()].map((k) => {
      const [market, ...rest] = k.split(":");
      return { market: market as Market, symbol: rest.join(":") };
    });
  }

  toJSON(): string {
    return JSON.stringify(Object.fromEntries(this.items));
  }

  static fromJSON(json: string): NewsStore {
    const store = new NewsStore();
    for (const [key, items] of Object.entries(JSON.parse(json) as Record<string, NewsItem[]>)) {
      const [market, ...rest] = key.split(":");
      store.import({ market: market as Market, symbol: rest.join(":") }, items);
    }
    return store;
  }
}
