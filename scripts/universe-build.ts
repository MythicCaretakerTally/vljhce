// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Universe builder (S0) — writes config/universe.json from three sources:
 *
 *   1. KR core: the existing KOSPI large-cap entries already in the file
 *   2. KOSDAQ top-100 by MARKET CAP (KRX daily snapshot — data-driven, no
 *      hand-maintained index membership)
 *   3. US: the S&P 100 snapshot in config/sp100.json
 *   +  USER INPUT: --symbols kr:035760,us:TSLA appends arbitrary names
 *
 * Filing ids resolve through the cached SEC/DART resolvers; a symbol whose
 * corp code / CIK cannot be resolved is SKIPPED WITH A NAMED REASON (it
 * would only ever hit the no-visible-filing gate anyway). Editing the
 * resulting universe.json is a registered change — every decision records
 * universe.version.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadDotEnv } from "../src/core/env";
import { fetchKrxTopByMarketCap } from "../src/data/adapters/krx";
import { loadCikMap, loadCorpCodeMap } from "../src/data/adapters/resolvers";
import { loadUniverse } from "../src/data/universe";
import type { Universe } from "../src/data/universe";

const REPO_ROOT = new URL("..", import.meta.url).pathname;
loadDotEnv(join(REPO_ROOT, ".env"));
const RESOLVER_DIR = join(REPO_ROOT, ".data/resolvers");
const KOSDAQ_TOP_N = 100;

function lastTradingSnapshotDd(): string {
  // Use the most recent likely-complete session: today-1, stepping back over weekends.
  const d = new Date(Date.now() - 24 * 60 * 60 * 1000);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

async function main(): Promise<void> {
  const symbolsArgIdx = process.argv.indexOf("--symbols");
  const userSymbols =
    symbolsArgIdx >= 0 && process.argv[symbolsArgIdx + 1]
      ? process.argv[symbolsArgIdx + 1]!.split(",").map((s) => s.trim()).filter(Boolean)
      : [];

  const current = loadUniverse(join(REPO_ROOT, "config/universe.json"));
  const corpCodes = await loadCorpCodeMap(join(RESOLVER_DIR, "kr-corpcodes.json"));
  const ciks = await loadCikMap(join(RESOLVER_DIR, "us-ciks.json"));
  const skipped: string[] = [];

  // 1. KR core — keep existing KOSPI entries.
  const kr = new Map(current.kr.map((e) => [e.symbol, e]));

  // 2. KOSDAQ top-100 by market cap.
  const basDd = lastTradingSnapshotDd();
  const kosdaq = await fetchKrxTopByMarketCap("kosdaq", basDd, KOSDAQ_TOP_N);
  if (kosdaq.length === 0) throw new Error(`KRX returned no KOSDAQ issues for ${basDd} (holiday?) — pick another date`);
  for (const issue of kosdaq) {
    if (kr.has(issue.code)) continue;
    const dartCorpCode = corpCodes[issue.code];
    if (!dartCorpCode) {
      skipped.push(`kr:${issue.code} (${issue.name}) — no DART corp code`);
      continue;
    }
    kr.set(issue.code, {
      symbol: issue.code,
      name: issue.name,
      sector: issue.sector,
      dartCorpCode,
      yahoo: `${issue.code}.KQ`,
    });
  }

  // 3. US — S&P 100 snapshot.
  const sp100 = JSON.parse(readFileSync(join(REPO_ROOT, "config/sp100.json"), "utf8")) as {
    tickers: { symbol: string; sector: string }[];
  };
  const us = new Map(current.us.map((e) => [e.symbol, e]));
  for (const { symbol, sector } of sp100.tickers) {
    const cik = ciks[symbol.toUpperCase()];
    if (!cik) {
      skipped.push(`us:${symbol} — no CIK`);
      continue;
    }
    us.set(symbol, { symbol, sector, cik, yahoo: symbol });
  }

  // 4. User input.
  for (const raw of userSymbols) {
    const [market, symbol] = raw.includes(":") ? (raw.split(":") as [string, string]) : [/^\d{6}$/.test(raw) ? "kr" : "us", raw];
    if (market === "kr") {
      const dartCorpCode = corpCodes[symbol!];
      if (!dartCorpCode) {
        skipped.push(`kr:${symbol} (user) — no DART corp code`);
        continue;
      }
      if (!kr.has(symbol!)) kr.set(symbol!, { symbol: symbol!, name: symbol!, sector: "user", dartCorpCode, yahoo: `${symbol}.KS` });
    } else {
      const upper = symbol!.toUpperCase();
      const cik = ciks[upper];
      if (!cik) {
        skipped.push(`us:${upper} (user) — no CIK`);
        continue;
      }
      if (!us.has(upper)) us.set(upper, { symbol: upper, sector: "user", cik, yahoo: upper });
    }
  }

  const universe: Universe = {
    version: `u-${new Date().toISOString().slice(0, 10)}-kosdaq${KOSDAQ_TOP_N}-sp100${userSymbols.length ? "-user" : ""}`,
    kr: [...kr.values()],
    us: [...us.values()],
  };
  writeFileSync(join(REPO_ROOT, "config/universe.json"), JSON.stringify(universe, null, 1), "utf8");
  console.log(`wrote config/universe.json ${universe.version}: kr=${universe.kr.length} us=${universe.us.length}`);
  if (skipped.length) {
    console.log(`skipped ${skipped.length} (named reasons — nothing silent):`);
    for (const s of skipped) console.log(`  ${s}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
