// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * SEC EDGAR companyfacts adapter — US annual fundamentals → FundamentalPoint.
 *
 * PIT availability = the ACTUAL 10-K filing date (EDGAR provides it — truer
 * PIT than the KR Apr-1 convention). Annual FY rows only. No key; SEC requires
 * a descriptive User-Agent (env EDGAR_USER_AGENT, fail-closed).
 */
import type { FundamentalPoint } from "../fundamental-store";

const SEC_FACTS_BASE = "https://data.sec.gov/api/xbrl/companyfacts";
const FETCH_TIMEOUT_MS = 20_000;

interface FactUnit {
  end?: string;
  val?: number;
  fy?: number;
  fp?: string;
  form?: string;
  filed?: string;
}
interface CompanyFacts {
  facts?: { "us-gaap"?: Record<string, { units?: Record<string, FactUnit[]> }> };
}

/** Latest annual (10-K, FY) value per period end for one us-gaap concept. */
function annualSeries(facts: CompanyFacts, concept: string, unitFilter?: (unit: string) => boolean): Map<string, FactUnit> {
  const units = facts.facts?.["us-gaap"]?.[concept]?.units ?? {};
  const out = new Map<string, FactUnit>();
  for (const [unit, rows] of Object.entries(units)) {
    if (unitFilter && !unitFilter(unit)) continue;
    for (const row of rows) {
      if (row.form !== "10-K" || row.fp !== "FY" || !row.end || typeof row.val !== "number") continue;
      const existing = out.get(row.end);
      if (!existing || (row.filed ?? "") > (existing.filed ?? "")) out.set(row.end, row);
    }
  }
  return out;
}

const usd = (u: string) => u === "USD";
const sharesUnit = (u: string) => u === "shares";

export interface EdgarPointResult {
  points: FundamentalPoint[];
  caveats: string[];
}

/** Pure parser: companyfacts JSON → PIT FundamentalPoints (annual only). */
export function parseCompanyFacts(json: unknown): EdgarPointResult {
  const facts = json as CompanyFacts;
  const caveats: string[] = [];
  // Fallback order: later spreads only fill period-ends the primary concept lacks.
  const merged = (...maps: Map<string, FactUnit>[]) => {
    const out = new Map<string, FactUnit>();
    for (const map of maps.reverse()) for (const [k, v] of map) out.set(k, v);
    return out;
  };
  const assets = annualSeries(facts, "Assets", usd);
  const equity = merged(
    annualSeries(facts, "StockholdersEquity", usd),
    annualSeries(facts, "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", usd),
  );
  const netIncome = annualSeries(facts, "NetIncomeLoss", usd);
  const cfo = merged(
    annualSeries(facts, "NetCashProvidedByUsedInOperatingActivities", usd),
    annualSeries(facts, "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations", usd),
  );
  const opInc = annualSeries(facts, "OperatingIncomeLoss", usd);
  const revenue = merged(
    annualSeries(facts, "RevenueFromContractWithCustomerExcludingAssessedTax", usd),
    annualSeries(facts, "Revenues", usd),
    annualSeries(facts, "SalesRevenueNet", usd),
  );
  const interest = merged(
    annualSeries(facts, "InterestExpense", usd),
    annualSeries(facts, "InterestExpenseNonoperating", usd),
  );
  const shares = merged(
    annualSeries(facts, "WeightedAverageNumberOfDilutedSharesOutstanding", sharesUnit),
    annualSeries(facts, "WeightedAverageNumberOfSharesOutstandingBasic", sharesUnit),
    annualSeries(facts, "CommonStockSharesOutstanding", sharesUnit),
    annualSeries(facts, "CommonStockSharesIssued", sharesUnit),
  );

  const points: FundamentalPoint[] = [];
  for (const [end, assetRow] of [...assets.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const eq = equity.get(end)?.val;
    const ni = netIncome.get(end)?.val;
    const cf = cfo.get(end)?.val;
    const sh = shares.get(end)?.val;
    const filed = assetRow.filed ? Date.parse(`${assetRow.filed}T00:00:00Z`) : NaN;
    const fiscal = Date.parse(`${end}T00:00:00Z`);
    if (eq === undefined || ni === undefined || cf === undefined || sh === undefined || sh <= 0 || !Number.isFinite(filed)) {
      caveats.push(`${end}: missing core fields — year dropped`);
      continue;
    }
    const op = opInc.get(end)?.val;
    const int = interest.get(end)?.val;
    if (op === undefined) caveats.push(`${end}: OperatingIncomeLoss missing — using NetIncomeLoss`);
    if (int === undefined) caveats.push(`${end}: InterestExpense missing — interestExpense=0 (leverage veto DISARMED)`);
    points.push({
      fiscalDate: fiscal,
      availabilityTs: filed,
      eps: ni / sh,
      bookValuePerShare: eq / sh,
      netIncome: ni,
      totalEquity: eq,
      totalAssets: assetRow.val!,
      operatingCashFlow: cf,
      operatingIncome: op ?? ni,
      interestExpense: Math.max(0, int ?? 0),
      sharesOutstanding: sh,
      revenue: revenue.get(end)?.val ?? null,
    });
  }
  return { points, caveats };
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export async function fetchUsFundamentals(
  cik: string,
  opts: { userAgent?: string; fetchImpl?: FetchLike } = {},
): Promise<EdgarPointResult> {
  const userAgent = opts.userAgent ?? process.env.EDGAR_USER_AGENT?.replace(/^"|"$/g, "");
  if (!userAgent) throw new Error("EDGAR_USER_AGENT is not set — US fundamentals ingest fails closed");
  const padded = cik.replace(/^0*/, "").padStart(10, "0");
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(`${SEC_FACTS_BASE}/CIK${padded}.json`, {
    headers: { "user-agent": userAgent, accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`EDGAR CIK${padded}: HTTP ${res.status}`);
  return parseCompanyFacts(await res.json());
}
