// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Real-data ingest (S1) — Yahoo daily bars + DART/EDGAR annual fundamentals
 * for the configured universe, persisted to .data/stores/.
 *
 * Fail-closed keys (DART_API_KEY, EDGAR_USER_AGENT); per-symbol failures are
 * recorded and REPORTED, never silently skipped. Sequential with a small
 * delay — SEC asks for ≤10 req/s.
 *
 * Usage: npm run ingest  (env: DART_API_KEY, EDGAR_USER_AGENT)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadDotEnv } from "../src/core/env";
import { PriceStore } from "../src/data/price-store";
import { FundamentalStore } from "../src/data/fundamental-store";
import { loadUniverse } from "../src/data/universe";
import { fetchYahooDaily } from "../src/data/adapters/yahoo";
import { fetchKrFundamentals } from "../src/data/adapters/dart";
import { fetchUsFundamentals } from "../src/data/adapters/edgar";
import { fetchGoogleNews } from "../src/data/adapters/news-rss";
import { NewsStore } from "../src/data/news-store";

const REPO_ROOT = new URL("..", import.meta.url).pathname;
const injected = loadDotEnv(join(REPO_ROOT, ".env"));
if (injected.length > 0) console.log(`env: loaded ${injected.join(", ")} from .env`);
const STORE_DIR = join(REPO_ROOT, ".data/stores");
const KR_YEARS = [2022, 2023, 2024, 2025]; // 4 years: 3y ROE floor + one prior year for growth deltas
const REQUEST_GAP_MS = 120;
const PERSIST_EVERY = 10; // symbols — a killed run loses at most this much work (imports are coverage-monotone)

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface SymbolReport {
  market: "kr" | "us";
  symbol: string;
  bars: number;
  lastBarDate: string | null;
  fundamentalYears: number;
  caveats: string[];
  error: string | null;
}

async function main(): Promise<void> {
  const universe = loadUniverse(join(REPO_ROOT, "config/universe.json"));
  mkdirSync(STORE_DIR, { recursive: true });

  const prices = existsSync(join(STORE_DIR, "prices.json"))
    ? PriceStore.fromJSON(readFileSync(join(STORE_DIR, "prices.json"), "utf8"))
    : new PriceStore();
  const fundamentals = existsSync(join(STORE_DIR, "fundamentals.json"))
    ? FundamentalStore.fromJSON(readFileSync(join(STORE_DIR, "fundamentals.json"), "utf8"))
    : new FundamentalStore();
  const news = existsSync(join(STORE_DIR, "news.json"))
    ? NewsStore.fromJSON(readFileSync(join(STORE_DIR, "news.json"), "utf8"))
    : new NewsStore();

  const reports: SymbolReport[] = [];
  const persist = () => {
    writeFileSync(join(STORE_DIR, "prices.json"), prices.toJSON(), "utf8");
    writeFileSync(join(STORE_DIR, "fundamentals.json"), fundamentals.toJSON(), "utf8");
    writeFileSync(join(STORE_DIR, "news.json"), news.toJSON(), "utf8");
  };
  // News for EVERY universe symbol — grows the reflection-rate sample base;
  // failures are per-symbol caveats, never silent.
  const fetchNewsFor = async (market: "kr" | "us", symbol: string, query: string, lang: "ko" | "en", report: SymbolReport) => {
    try {
      news.import({ market, symbol }, await fetchGoogleNews(query, { lang }));
    } catch (err) {
      report.caveats.push(`news fetch failed: ${err instanceof Error ? err.message : err}`);
    }
  };

  for (const entry of universe.kr) {
    const report: SymbolReport = { market: "kr", symbol: entry.symbol, bars: 0, lastBarDate: null, fundamentalYears: 0, caveats: [], error: null };
    try {
      const bars = await fetchYahooDaily(entry.yahoo, { range: "3y" });
      prices.importSeries({ market: "kr", symbol: entry.symbol }, bars);
      report.bars = bars.length;
      report.lastBarDate = bars.length ? new Date(bars[bars.length - 1]!.ts).toISOString().slice(0, 10) : null;
      await sleep(REQUEST_GAP_MS);
      const { points, caveats } = await fetchKrFundamentals(entry.dartCorpCode, KR_YEARS);
      fundamentals.import({ market: "kr", symbol: entry.symbol }, points);
      report.fundamentalYears = points.length;
      report.caveats = caveats;
      await fetchNewsFor("kr", entry.symbol, entry.name, "ko", report);
    } catch (err) {
      report.error = err instanceof Error ? err.message : String(err);
    }
    reports.push(report);
    console.log(`kr ${entry.symbol} ${entry.name}: bars=${report.bars} fy=${report.fundamentalYears}${report.error ? ` ERROR=${report.error}` : ""}`);
    if (reports.length % PERSIST_EVERY === 0) persist();
    await sleep(REQUEST_GAP_MS);
  }

  for (const entry of universe.us) {
    const report: SymbolReport = { market: "us", symbol: entry.symbol, bars: 0, lastBarDate: null, fundamentalYears: 0, caveats: [], error: null };
    try {
      const bars = await fetchYahooDaily(entry.yahoo, { range: "3y" });
      prices.importSeries({ market: "us", symbol: entry.symbol }, bars);
      report.bars = bars.length;
      report.lastBarDate = bars.length ? new Date(bars[bars.length - 1]!.ts).toISOString().slice(0, 10) : null;
      await sleep(REQUEST_GAP_MS);
      const { points, caveats } = await fetchUsFundamentals(entry.cik);
      fundamentals.import({ market: "us", symbol: entry.symbol }, points);
      report.fundamentalYears = points.length;
      report.caveats = caveats;
      await fetchNewsFor("us", entry.symbol, `${entry.symbol} stock`, "en", report);
    } catch (err) {
      report.error = err instanceof Error ? err.message : String(err);
    }
    reports.push(report);
    console.log(`us ${entry.symbol}: bars=${report.bars} fy=${report.fundamentalYears}${report.error ? ` ERROR=${report.error}` : ""}`);
    if (reports.length % PERSIST_EVERY === 0) persist();
    await sleep(REQUEST_GAP_MS);
  }

  persist();
  writeFileSync(
    join(STORE_DIR, "ingest-report.json"),
    JSON.stringify({ ts: Date.now(), universeVersion: universe.version, reports }, null, 1),
    "utf8",
  );

  const failed = reports.filter((r) => r.error !== null);
  const caveated = reports.filter((r) => r.caveats.length > 0);
  console.log(`\ningest done: ${reports.length} symbols, ${failed.length} failed, ${caveated.length} with caveats`);
  for (const r of failed) console.log(`  FAILED ${r.market} ${r.symbol}: ${r.error}`);
  for (const r of caveated) console.log(`  CAVEAT ${r.market} ${r.symbol}: ${r.caveats.join(" | ")}`);
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
