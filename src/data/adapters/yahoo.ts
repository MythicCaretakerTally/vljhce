// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Yahoo Finance daily-bar adapter (no key). Ported from the lab's importer:
 * skips null/holiday slots and DROPS the still-forming bar of the current
 * session — persisting a partial-day close as final leaks intraday state into
 * research (the lab's forming-bar lesson). dollarVolume = close × volume.
 */
import type { DailyBar } from "../price-store";

const YAHOO_BASE = "https://query1.finance.yahoo.com";
const DAY_MS = 86_400_000;
const FETCH_TIMEOUT_MS = 15_000;

interface YahooQuote {
  close?: (number | null)[];
  volume?: (number | null)[];
}
interface YahooChart {
  chart?: { result?: { timestamp?: number[]; indicators?: { quote?: YahooQuote[] } }[] };
}

/** Pure parser: Yahoo chart JSON → ascending DailyBar[], forming bar dropped. */
export function parseYahooDaily(json: unknown, nowMs: number): DailyBar[] {
  const result = (json as YahooChart)?.chart?.result?.[0];
  if (!result) return [];
  const ts = result.timestamp ?? [];
  const quote = result.indicators?.quote?.[0] ?? {};
  const cutoff = nowMs - DAY_MS;
  const bars: DailyBar[] = [];
  for (let i = 0; i < ts.length; i++) {
    const close = quote.close?.[i];
    if (typeof close !== "number" || !Number.isFinite(close) || close <= 0) continue;
    const timestamp = ts[i]! * 1000; // Yahoo timestamps are epoch SECONDS
    if (timestamp > cutoff) continue; // still-forming session bar
    const volume = quote.volume?.[i];
    const shares = typeof volume === "number" && Number.isFinite(volume) ? volume : 0;
    bars.push({ ts: timestamp, close, dollarVolume: close * shares });
  }
  return bars.sort((a, b) => a.ts - b.ts);
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export async function fetchYahooDaily(
  yahooSymbol: string,
  opts: { range?: string; nowMs?: number; fetchImpl?: FetchLike } = {},
): Promise<DailyBar[]> {
  const range = opts.range ?? "2y";
  const url = `${YAHOO_BASE}/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=1d&range=${range}`;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(url, {
    headers: { "user-agent": "Mozilla/5.0 (agentic-investment-pool)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`yahoo ${yahooSymbol}: HTTP ${res.status}`);
  return parseYahooDaily(await res.json(), opts.nowMs ?? Date.now());
}
