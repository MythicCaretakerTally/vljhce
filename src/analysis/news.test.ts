// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import { NewsStore } from "../data/news-store";
import { parseNewsRss } from "../data/adapters/news-rss";
import { analyzeNews, classifyEvents } from "./news-analyzer";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 7, 1);
const KEY = { market: "us" as const, symbol: "FDX" };

function item(daysAgo: number, title: string) {
  return { ts: T0 - daysAgo * DAY, title, source: "test", url: "u" };
}

describe("NewsStore", () => {
  test("PIT window read: only items published in (asOf−window, asOf]", () => {
    const store = new NewsStore();
    store.import(KEY, [item(40, "old"), item(5, "recent"), item(-2, "FUTURE — must be invisible")]);
    const items = store.itemsAsOf(KEY, T0, 30 * DAY);
    expect(items.map((i) => i.title)).toEqual(["recent"]);
  });

  test("undated items are unconstructible; dedupe by (ts,title); roundtrip", () => {
    const store = new NewsStore();
    expect(() => store.import(KEY, [{ ts: 0, title: "no date", source: "t", url: "u" }])).toThrow();
    store.import(KEY, [item(1, "a"), item(1, "a"), item(2, "b")]);
    expect(store.itemsAsOf(KEY, T0, 30 * DAY)).toHaveLength(2);
    const revived = NewsStore.fromJSON(store.toJSON());
    expect(revived.itemsAsOf(KEY, T0, 30 * DAY)).toEqual(store.itemsAsOf(KEY, T0, 30 * DAY));
  });
});

describe("parseNewsRss", () => {
  test("parses items, decodes CDATA/entities, drops undated", () => {
    const xml = `<rss><channel>
      <item><title><![CDATA[FedEx beats &amp; raises outlook]]></title><link>https://x/1</link><pubDate>Fri, 31 Jul 2026 12:00:00 GMT</pubDate></item>
      <item><title>No date item</title><link>https://x/2</link></item>
    </channel></rss>`;
    const items = parseNewsRss(xml);
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe("FedEx beats & raises outlook");
    expect(items[0]!.ts).toBe(Date.parse("2026-07-31T12:00:00Z"));
  });

  test("garbage → empty", () => {
    expect(parseNewsRss("not xml")).toEqual([]);
  });
});

describe("news analyzer (D)", () => {
  test("event taxonomy: category + rumor/announced by wording, EN and KR", () => {
    const events = classifyEvents([
      item(1, "Company reportedly in talks over acquisition of rival"),
      item(2, "Regulator fines company over data practices"),
      item(3, "회사, 유상증자 결정 공시"),
      item(4, "plain headline with no event"),
    ]);
    expect(events).toHaveLength(3);
    expect(events[0]).toMatchObject({ category: "mna", status: "rumor" });
    expect(events[1]).toMatchObject({ category: "regulatory", status: "announced" });
    expect(events[2]).toMatchObject({ category: "offering", status: "announced" });
  });

  test("lexicon sentiment nets positive vs negative hits; empty lexicon = 0", () => {
    const signal = analyzeNews(
      [item(1, "Shares surge as company beats estimates"), item(2, "Analyst cuts target after weak quarter")],
      T0,
    );
    expect(signal.positiveHits).toBeGreaterThan(0);
    expect(signal.negativeHits).toBeGreaterThan(0);
    expect(Math.abs(signal.netSentiment)).toBeLessThanOrEqual(1);
    expect(analyzeNews([item(1, "neutral headline")], T0).netSentiment).toBe(0);
  });

  test("attention counts and recent-first headlines", () => {
    const signal = analyzeNews([item(20, "old"), item(3, "mid"), item(1, "new")], T0);
    expect(signal.itemCount).toBe(3);
    expect(signal.count7d).toBe(2);
    expect(signal.headlines[0]!.title).toBe("new");
  });
});
