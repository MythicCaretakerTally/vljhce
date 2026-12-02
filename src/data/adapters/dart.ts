// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * DART OpenAPI adapter — KR annual fundamentals → FundamentalPoint.
 *
 * Ported from the lab's dart-client with two changes for this pipeline:
 * additionally extracts operating income and finance costs (interest) for the
 * leverage veto, and derives eps / bookValuePerShare from the common-share
 * count. PIT availability = Apr 1 of the following year (annual reports are
 * due end of March) — the filing-availability discipline, not the fiscal date.
 *
 * Key comes from env DART_API_KEY (never committed). Missing optional fields
 * are reported to the caller via `caveats` — the ingest summary surfaces them
 * instead of silently defaulting.
 */
import type { FundamentalPoint } from "../fundamental-store";

const DART_BASE = "https://opendart.fss.or.kr/api";
const ANNUAL_REPORT_CODE = "11011";
const FETCH_TIMEOUT_MS = 15_000;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** DART amount string ("1,234", "(4,480)", "-", "") → number|undefined. */
export function parseDartAmount(v: unknown): number | undefined {
  if (typeof v !== "string" && typeof v !== "number") return undefined;
  let s = String(v).trim().replace(/,/g, "");
  if (s === "" || s === "-") return undefined;
  const paren = /^\(.*\)$/.test(s);
  if (paren) s = s.slice(1, -1);
  const n = Number(s);
  if (!Number.isFinite(n)) return undefined;
  return paren ? -n : n;
}

export interface DartAnnual {
  year: number;
  assets: number | undefined;
  equity: number | undefined;
  netIncome: number | undefined;
  cfo: number | undefined;
  operatingIncome: number | undefined;
  financeCosts: number | undefined;
  revenue: number | undefined;
}

/** Parse a fnlttSinglAcntAll body; undefined on DART error body or garbage. */
export function parseDartAnnual(json: unknown, year: number): DartAnnual | undefined {
  if (!isPlainObject(json) || json["status"] !== "000") return undefined;
  const list = json["list"];
  if (!Array.isArray(list)) return undefined;
  const pick = (sjDivs: string[], ...accountIds: string[]): number | undefined => {
    for (const accountId of accountIds) {
      for (const raw of list) {
        if (!isPlainObject(raw)) continue;
        if (sjDivs.includes(String(raw["sj_div"])) && raw["account_id"] === accountId) {
          const v = parseDartAmount(raw["thstrm_amount"]);
          if (v !== undefined) return v;
        }
      }
    }
    return undefined;
  };
  return {
    year,
    assets: pick(["BS"], "ifrs-full_Assets", "ifrs_Assets"),
    equity: pick(["BS"], "ifrs-full_Equity", "ifrs_Equity", "ifrs-full_EquityAttributableToOwnersOfParent"),
    netIncome: pick(["IS", "CIS"], "ifrs-full_ProfitLoss", "ifrs_ProfitLoss"),
    cfo: pick(["CF"], "ifrs-full_CashFlowsFromUsedInOperatingActivities", "ifrs_CashFlowsFromUsedInOperatingActivities"),
    operatingIncome: pick(["IS", "CIS"], "dart_OperatingIncomeLoss", "ifrs-full_ProfitLossFromOperatingActivities"),
    financeCosts: pick(["IS", "CIS"], "ifrs-full_FinanceCosts", "ifrs_FinanceCosts"),
    revenue: pick(["IS", "CIS"], "ifrs-full_Revenue", "ifrs_Revenue"),
  };
}

/** stockTotqySttus body → common-share issued total (보통주 istc_totqy). */
export function parseDartShares(json: unknown): number | undefined {
  if (!isPlainObject(json) || json["status"] !== "000") return undefined;
  const list = json["list"];
  if (!Array.isArray(list)) return undefined;
  for (const raw of list) {
    if (!isPlainObject(raw)) continue;
    if (typeof raw["se"] === "string" && raw["se"].startsWith("보통주")) {
      const v = parseDartAmount(raw["istc_totqy"]);
      if (v !== undefined && v > 0) return v;
    }
  }
  return undefined;
}

/** Conservative PIT availability for a KR fiscal-year filing: Apr 1 next year. */
export function krFiscalAvailabilityMs(year: number): number {
  return Date.UTC(year + 1, 3, 1);
}

export interface DartPointResult {
  points: FundamentalPoint[];
  /** Fields that were missing and how they were handled — surfaced, never silent. */
  caveats: string[];
}

/** Assemble FundamentalPoints from parsed annuals + share counts. Pure. */
export function toFundamentalPoints(annuals: DartAnnual[], sharesByYear: Record<number, number>): DartPointResult {
  const caveats: string[] = [];
  const points: FundamentalPoint[] = [];
  for (const a of [...annuals].sort((x, y) => x.year - y.year)) {
    const shares = sharesByYear[a.year];
    if (
      a.assets === undefined ||
      a.equity === undefined ||
      a.netIncome === undefined ||
      a.cfo === undefined ||
      shares === undefined
    ) {
      caveats.push(`${a.year}: missing core fields (assets/equity/netIncome/cfo/shares) — year dropped`);
      continue;
    }
    if (a.operatingIncome === undefined) caveats.push(`${a.year}: operatingIncome missing — using netIncome (coverage veto degraded)`);
    if (a.financeCosts === undefined) caveats.push(`${a.year}: financeCosts missing — interestExpense=0 (leverage veto DISARMED for this name)`);
    points.push({
      fiscalDate: Date.UTC(a.year, 11, 31),
      availabilityTs: krFiscalAvailabilityMs(a.year),
      eps: a.netIncome / shares,
      bookValuePerShare: a.equity / shares,
      netIncome: a.netIncome,
      totalEquity: a.equity,
      totalAssets: a.assets,
      operatingCashFlow: a.cfo,
      operatingIncome: a.operatingIncome ?? a.netIncome,
      interestExpense: Math.max(0, a.financeCosts ?? 0),
      sharesOutstanding: shares,
      revenue: a.revenue ?? null,
    });
  }
  return { points, caveats };
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

async function getJson(url: string, fetchImpl: FetchLike): Promise<unknown> {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`DART HTTP ${res.status}`);
  return res.json();
}

/** Fetch the given fiscal years for one corp. Fails closed without a key. */
export async function fetchKrFundamentals(
  corpCode: string,
  years: number[],
  opts: { apiKey?: string; fetchImpl?: FetchLike } = {},
): Promise<DartPointResult> {
  const apiKey = opts.apiKey ?? process.env.DART_API_KEY;
  if (!apiKey) throw new Error("DART_API_KEY is not set — KR fundamentals ingest fails closed");
  const fetchImpl = opts.fetchImpl ?? fetch;
  const annuals: DartAnnual[] = [];
  const sharesByYear: Record<number, number> = {};
  for (const year of years) {
    const finUrl = `${DART_BASE}/fnlttSinglAcntAll.json?crtfc_key=${apiKey}&corp_code=${corpCode}&bsns_year=${year}&reprt_code=${ANNUAL_REPORT_CODE}&fs_div=CFS`;
    const annual = parseDartAnnual(await getJson(finUrl, fetchImpl), year);
    if (annual) annuals.push(annual);
    const sharesUrl = `${DART_BASE}/stockTotqySttus.json?crtfc_key=${apiKey}&corp_code=${corpCode}&bsns_year=${year}&reprt_code=${ANNUAL_REPORT_CODE}`;
    const shares = parseDartShares(await getJson(sharesUrl, fetchImpl));
    if (shares !== undefined) sharesByYear[year] = shares;
  }
  return toFundamentalPoints(annuals, sharesByYear);
}
