// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Filing-disclosure adapters — official disclosure TITLES as dated NewsItems.
 *
 * KR: DART list.json (report_nm + rcept_dt per corp) — the Korean titles hit
 * the event taxonomy's KR keywords (유상증자, 소송, 합병…) directly.
 * US: EDGAR submissions API (form type + primary doc description + filingDate).
 *
 * Both merge into the NewsStore (source "dart-filing" / "edgar-filing"), so
 * PIT, the event radar, and the reflection-rate calibration apply unchanged.
 * Disclosure titles are OFFICIAL — the debate may cite them as [Actual].
 */
import type { NewsItem } from "../news-store";

const DART_BASE = "https://opendart.fss.or.kr/api";
const SEC_SUBMISSIONS_BASE = "https://data.sec.gov/submissions";
const FETCH_TIMEOUT_MS = 20_000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** DART list.json body → NewsItems (rcept_dt YYYYMMDD, KST end-of-day → UTC ms). */
export function parseDartList(json: unknown): NewsItem[] {
  if (!isPlainObject(json) || json["status"] !== "000" || !Array.isArray(json["list"])) return [];
  const items: NewsItem[] = [];
  for (const raw of json["list"]) {
    if (!isPlainObject(raw)) continue;
    const title = typeof raw["report_nm"] === "string" ? raw["report_nm"].trim() : "";
    const rceptDt = typeof raw["rcept_dt"] === "string" ? raw["rcept_dt"] : "";
    const rceptNo = typeof raw["rcept_no"] === "string" ? raw["rcept_no"] : "";
    if (title === "" || !/^\d{8}$/.test(rceptDt)) continue;
    const ts =
      Date.UTC(Number(rceptDt.slice(0, 4)), Number(rceptDt.slice(4, 6)) - 1, Number(rceptDt.slice(6, 8))) -
      KST_OFFSET_MS +
      18 * 60 * 60 * 1000; // 18:00 KST — conservative same-day availability
    items.push({
      ts,
      title,
      source: "dart-filing",
      url: rceptNo ? `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${rceptNo}` : "n/a",
    });
  }
  return items.sort((a, b) => a.ts - b.ts);
}

/** EDGAR submissions body → NewsItems from the recent-filings columns. */
export function parseEdgarSubmissions(json: unknown, maxItems = 40): NewsItem[] {
  const recent = (json as { filings?: { recent?: Record<string, unknown> } })?.filings?.recent;
  if (!isPlainObject(recent)) return [];
  const forms = Array.isArray(recent["form"]) ? (recent["form"] as unknown[]) : [];
  const dates = Array.isArray(recent["filingDate"]) ? (recent["filingDate"] as unknown[]) : [];
  const docs = Array.isArray(recent["primaryDocDescription"]) ? (recent["primaryDocDescription"] as unknown[]) : [];
  const accession = Array.isArray(recent["accessionNumber"]) ? (recent["accessionNumber"] as unknown[]) : [];
  const items: NewsItem[] = [];
  for (let i = 0; i < Math.min(forms.length, maxItems); i++) {
    const form = typeof forms[i] === "string" ? (forms[i] as string) : "";
    const dateStr = typeof dates[i] === "string" ? (dates[i] as string) : "";
    const ts = Date.parse(`${dateStr}T21:00:00Z`); // US filings land during/after the US session
    if (form === "" || !Number.isFinite(ts)) continue;
    const desc = typeof docs[i] === "string" && (docs[i] as string).trim() !== "" ? ` — ${(docs[i] as string).trim()}` : "";
    items.push({
      ts,
      title: `SEC filing ${form}${desc}`,
      source: "edgar-filing",
      url: typeof accession[i] === "string" ? `https://www.sec.gov/Archives/edgar/data/${accession[i]}` : "n/a",
    });
  }
  return items.sort((a, b) => a.ts - b.ts);
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export async function fetchDartDisclosures(
  corpCode: string,
  opts: { days?: number; apiKey?: string; nowMs?: number; fetchImpl?: FetchLike } = {},
): Promise<NewsItem[]> {
  const apiKey = opts.apiKey ?? process.env.DART_API_KEY;
  if (!apiKey) throw new Error("DART_API_KEY is not set — disclosure fetch fails closed");
  const now = opts.nowMs ?? Date.now();
  const days = opts.days ?? 90;
  const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
  const url = `${DART_BASE}/list.json?crtfc_key=${apiKey}&corp_code=${corpCode}&bgn_de=${fmt(now - days * 86400000)}&end_de=${fmt(now)}&page_count=100`;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`DART list ${corpCode}: HTTP ${res.status}`);
  return parseDartList(await res.json());
}

export async function fetchEdgarDisclosures(
  cik: string,
  opts: { userAgent?: string; fetchImpl?: FetchLike } = {},
): Promise<NewsItem[]> {
  const userAgent = opts.userAgent ?? process.env.EDGAR_USER_AGENT?.replace(/^"|"$/g, "");
  if (!userAgent) throw new Error("EDGAR_USER_AGENT is not set — disclosure fetch fails closed");
  const padded = cik.replace(/^0*/, "").padStart(10, "0");
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(`${SEC_SUBMISSIONS_BASE}/CIK${padded}.json`, {
    headers: { "user-agent": userAgent, accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`EDGAR submissions CIK${padded}: HTTP ${res.status}`);
  return parseEdgarSubmissions(await res.json());
}
