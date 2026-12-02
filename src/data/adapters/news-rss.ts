// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Google News RSS adapter (no key) — per-symbol news by search query
 * (company name for KR, "TICKER stock" for US). Items without a parseable
 * pubDate are DROPPED — the NewsStore refuses undated items by construction
 * (PIT for prose).
 */
import type { NewsItem } from "../news-store";

const RSS_BASE = "https://news.google.com/rss/search";
const FETCH_TIMEOUT_MS = 15_000;

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[(.*?)\]\]>/gs, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

/** Pure parser: RSS XML → dated NewsItems (undated items dropped). */
export function parseNewsRss(xml: string, source = "google-news"): NewsItem[] {
  const items: NewsItem[] = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/g;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1]!;
    const title = decodeEntities(/<title>([\s\S]*?)<\/title>/.exec(block)?.[1] ?? "");
    const link = decodeEntities(/<link>([\s\S]*?)<\/link>/.exec(block)?.[1] ?? "");
    const pubDate = /<pubDate>([\s\S]*?)<\/pubDate>/.exec(block)?.[1] ?? "";
    const ts = Date.parse(pubDate.trim());
    if (title === "" || !Number.isFinite(ts) || ts <= 0) continue; // undated/blank ⇒ inadmissible
    items.push({ ts, title, source, url: link || "n/a" });
  }
  return items.sort((a, b) => a.ts - b.ts);
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export async function fetchGoogleNews(
  query: string,
  opts: { lang?: "en" | "ko"; fetchImpl?: FetchLike } = {},
): Promise<NewsItem[]> {
  const lang = opts.lang ?? "en";
  const locale = lang === "ko" ? "hl=ko&gl=KR&ceid=KR:ko" : "hl=en-US&gl=US&ceid=US:en";
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(`${RSS_BASE}?q=${encodeURIComponent(query)}&${locale}`, {
    headers: { "user-agent": "Mozilla/5.0 (agentic-investment-pool)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`google news "${query}": HTTP ${res.status}`);
  return parseNewsRss(await res.text());
}
