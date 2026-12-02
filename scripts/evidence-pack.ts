// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Extracts a per-symbol evidence pack (factor values, PIT fundamentals,
 * ImpliedExpectations, veto status) from the REAL ingested stores for a
 * debate session. Output is the ONLY quantitative source a chair may cite.
 *
 * Usage: tsx scripts/evidence-pack.ts <out.json> <market:symbol> [...]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PriceStore } from "../src/data/price-store";
import { FundamentalStore } from "../src/data/fundamental-store";
import type { Market } from "../src/data/price-store";
import { aboveTrend, amihudIlliquidity, momentumReturn, realizedVol, trailingDollarVolume } from "../src/screen/factors";
import { computeImpliedExpectations } from "../src/screen/expectation-engine";
import { loadScreenConfig } from "../src/screen/screen-engine";

const REPO_ROOT = new URL("..", import.meta.url).pathname;
const STORE_DIR = join(REPO_ROOT, ".data/stores");
const WACC = 0.09;

const [outPath, ...keys] = process.argv.slice(2);
if (!outPath || keys.length === 0) throw new Error("usage: evidence-pack.ts <out.json> <market:symbol>...");

const prices = PriceStore.fromJSON(readFileSync(join(STORE_DIR, "prices.json"), "utf8"));
const fundamentals = FundamentalStore.fromJSON(readFileSync(join(STORE_DIR, "fundamentals.json"), "utf8"));
const { config } = loadScreenConfig(join(REPO_ROOT, "config/screen.json"));
const asOf = Date.now();

const packs = keys.map((raw) => {
  const [market, symbol] = raw.split(":") as [Market, string];
  const key = { market, symbol };
  const bars = prices.barsAsOf(key, asOf);
  const last = bars[bars.length - 1]!;
  const metrics = fundamentals.metricsAsOf(key, asOf, last.close);
  const points = fundamentals.availableAsOf(key, asOf).slice(-4);
  const implied =
    metrics && metrics.epsToPrice > 0 && metrics.bookToPrice > 0
      ? computeImpliedExpectations({
          symbol, ts: asOf, screenVersion: "debate-test", wacc: WACC,
          epsToPrice: metrics.epsToPrice, bookToPrice: metrics.bookToPrice, roe: metrics.roe,
        })
      : null;
  const vetoes = metrics
    ? {
        negativeEquity: metrics.negativeEquity,
        accrualsBlowout: metrics.accrualsRatio > config.vetoes.accrualsRatioMax,
        leverageVeto: metrics.interestCoverage < config.vetoes.interestCoverageMin,
        leverageVetoDisarmed: metrics.interestCoverage === Infinity,
        heavyNetIssuance: (metrics.netIssuance ?? 0) > config.vetoes.netIssuanceMax,
      }
    : null;
  return {
    market, symbol,
    asOfDate: new Date(asOf).toISOString().slice(0, 10),
    lastClose: last.close,
    lastBarDate: new Date(last.ts).toISOString().slice(0, 10),
    technical: {
      mom12_1: momentumReturn(bars, 12, 1),
      mom6_1: momentumReturn(bars, 6, 1),
      above200dTrend: aboveTrend(bars, 200),
      realizedVolAnnualized: realizedVol(bars, 63),
      amihud: amihudIlliquidity(bars, 63),
      trailingDollarVolume21d: trailingDollarVolume(bars, 21),
      return1y: bars.length > 252 ? last.close / bars[bars.length - 253]!.close - 1 : null,
    },
    fundamentals: metrics,
    annualHistory: points.map((p) => ({
      fiscalDate: new Date(p.fiscalDate).toISOString().slice(0, 10),
      availableFrom: new Date(p.availabilityTs).toISOString().slice(0, 10),
      eps: p.eps, bookValuePerShare: p.bookValuePerShare, netIncome: p.netIncome,
      totalEquity: p.totalEquity, totalAssets: p.totalAssets,
      operatingCashFlow: p.operatingCashFlow, operatingIncome: p.operatingIncome,
      interestExpense: p.interestExpense, sharesOutstanding: p.sharesOutstanding,
    })),
    impliedExpectations: implied,
    vetoStatus: vetoes,
  };
});

writeFileSync(outPath, JSON.stringify(packs, null, 1), "utf8");
console.log(`wrote ${outPath}: ${packs.map((p) => `${p.market}:${p.symbol}`).join(", ")}`);
