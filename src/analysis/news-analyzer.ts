/**
 * NewsAnalyzer (D) — deterministic analysis over PIT news items.
 *
 * Authority: T0 context + S4 debate evidence ONLY. The output NEVER gates the
 * S3 screen and NEVER sizes a position (C1 — attention is a cost, not a
 * signal; a name in the news a lot is not thereby a better trade). What it
 * produces:
 *   - event radar entries (keyword taxonomy, rumor vs announced by wording)
 *   - a lexicon net-sentiment in [-1, 1] (labeled heuristic — the debate may
 *     cite it only as [Estimated])
 *   - attention counts (7d / window)
 */
import type { NewsItem } from "../data/news-store";

export interface DetectedEvent {
  category: "mna" | "regulatory" | "litigation" | "offering" | "guidance" | "earnings" | "insider";
  status: "rumor" | "announced";
  title: string;
  ts: number;
}

/** QUANT track (D): numeric indicator values. Never gates the screen (C1). */
export interface NewsQuantSignal {
  itemCount: number;
  count7d: number;
  /** Lexicon heuristic, [-1, 1]; 0 when no lexicon hits. Cite as [Estimated] only. */
  netSentiment: number;
  positiveHits: number;
  negativeHits: number;
  events: DetectedEvent[];
}

/** QUAL track: structured prose evidence for the S4 debate — interpreted by personas, not scored by D. */
export interface NewsQualPack {
  headlines: { ts: number; title: string; source: string }[];
  /** Event snippets with rumor/announced status — the debate's event-radar input. */
  eventSnippets: { category: DetectedEvent["category"]; status: DetectedEvent["status"]; ts: number; title: string }[];
}

/** Back-compat shape used by the console and evidence packs. */
export interface NewsSignal extends NewsQuantSignal {
  headlines: NewsQualPack["headlines"];
}

const EVENT_TAXONOMY: { category: DetectedEvent["category"]; keywords: RegExp }[] = [
  { category: "mna", keywords: /\b(merger|acquisition|acquires?|takeover|buyout)\b|인수|합병/i },
  { category: "regulatory", keywords: /\b(antitrust|regulator|FTC|DOJ|probe|investigation|fine[sd]?)\b|규제|제재|공정위|조사/i },
  { category: "litigation", keywords: /\b(lawsuit|sues?|settlement|court)\b|소송|배상|판결/i },
  { category: "offering", keywords: /\b(offering|share sale|dilut(?:ion|ive)|convertible)\b|유상증자|전환사채|신주/i },
  { category: "guidance", keywords: /\b(guidance|forecast|outlook|raises|cuts)\b|가이던스|전망치?/i },
  { category: "earnings", keywords: /\b(earnings|quarterly results|Q[1-4] results)\b|실적|분기\s*실적/i },
  { category: "insider", keywords: /\b(insider|stake|activist)\b|지분|행동주의/i },
];

const RUMOR_RE = /\b(reportedly|rumou?rs?|in talks|considering|weighs?|may|could)\b|검토|추진|보도|설(?![a-가-힣])/i;

const POSITIVE_RE = /\b(beats?|record|surges?|jumps?|upgrades?|raises|tops|strong|profits?|wins?)\b|호실적|상향|급등|수주|흑자|최대/gi;
const NEGATIVE_RE = /\b(miss(?:es)?|cuts?|downgrades?|falls?|plunges?|lawsuit|probe|recall|layoffs?|weak|losses?)\b|하향|급락|적자|소송|리콜|감원/gi;

const DAY_MS = 24 * 60 * 60 * 1000;

export function classifyEvents(items: NewsItem[]): DetectedEvent[] {
  const events: DetectedEvent[] = [];
  for (const item of items) {
    for (const { category, keywords } of EVENT_TAXONOMY) {
      if (keywords.test(item.title)) {
        events.push({
          category,
          status: RUMOR_RE.test(item.title) ? "rumor" : "announced",
          title: item.title,
          ts: item.ts,
        });
        break; // first matching category wins — one event per headline
      }
    }
  }
  return events;
}

/** QUANT track: deterministic indicator values over a PIT item set. */
export function analyzeNewsQuant(items: NewsItem[], asOf: number): NewsQuantSignal {
  let positiveHits = 0;
  let negativeHits = 0;
  for (const item of items) {
    positiveHits += item.title.match(POSITIVE_RE)?.length ?? 0;
    negativeHits += item.title.match(NEGATIVE_RE)?.length ?? 0;
  }
  const totalHits = positiveHits + negativeHits;
  return {
    itemCount: items.length,
    count7d: items.filter((i) => i.ts > asOf - 7 * DAY_MS).length,
    netSentiment: totalHits === 0 ? 0 : (positiveHits - negativeHits) / totalHits,
    positiveHits,
    negativeHits,
    events: classifyEvents(items),
  };
}

/** QUAL track: structured evidence for S4 — persona-interpreted, never D-scored. */
export function buildNewsQualPack(items: NewsItem[]): NewsQualPack {
  return {
    headlines: [...items]
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 8)
      .map(({ ts, title, source }) => ({ ts, title, source })),
    eventSnippets: classifyEvents(items).map(({ category, status, ts, title }) => ({ category, status, ts, title })),
  };
}

/** Combined back-compat view (quant + top headlines). */
export function analyzeNews(items: NewsItem[], asOf: number): NewsSignal {
  return { ...analyzeNewsQuant(items, asOf), headlines: buildNewsQualPack(items).headlines };
}
