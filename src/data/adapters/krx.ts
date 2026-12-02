// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * KRX OpenAPI adapter (data-dbg.krx.co.kr) — per-date snapshot of ALL issues
 * on a market, used to build the KR universe by MARKET CAP rank (data-driven,
 * no hand-maintained index membership). AUTH_KEY header from env
 * KRX_DATA_API_KEY, fail-closed.
 */

const KRX_BASE = "https://data-dbg.krx.co.kr";
const FETCH_TIMEOUT_MS = 20_000;

export interface KrxIssue {
  code: string; // 6-digit short code
  name: string;
  sector: string;
  marketCap: number;
  close: number;
}

const num = (v: unknown): number => {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v : "";
  const n = Number(s.replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : NaN;
};

/** Pure parser: KRX {OutBlock_1: [...]} → issues with a finite market cap. */
export function parseKrxSnapshot(json: unknown): KrxIssue[] {
  const block = (json as { OutBlock_1?: unknown })?.OutBlock_1;
  if (!Array.isArray(block)) return [];
  const out: KrxIssue[] = [];
  for (const raw of block) {
    if (typeof raw !== "object" || raw === null) continue;
    const row = raw as Record<string, unknown>;
    const code = typeof row.ISU_CD === "string" ? row.ISU_CD : "";
    const marketCap = num(row.MKTCAP);
    const close = num(row.TDD_CLSPRC);
    if (!/^\d{6}$/.test(code) || !Number.isFinite(marketCap) || marketCap <= 0 || !Number.isFinite(close)) continue;
    out.push({
      code,
      name: typeof row.ISU_NM === "string" ? row.ISU_NM : code,
      sector: typeof row.SECT_TP_NM === "string" && row.SECT_TP_NM.trim() !== "" ? row.SECT_TP_NM : "kosdaq",
      marketCap,
      close,
    });
  }
  return out;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Top-N issues by market cap for a market snapshot date (YYYYMMDD). */
export async function fetchKrxTopByMarketCap(
  market: "kosdaq" | "kospi",
  basDd: string,
  topN: number,
  opts: { apiKey?: string; fetchImpl?: FetchLike } = {},
): Promise<KrxIssue[]> {
  const apiKey = opts.apiKey ?? process.env.KRX_DATA_API_KEY;
  if (!apiKey) throw new Error("KRX_DATA_API_KEY is not set — KR universe build fails closed");
  const path = market === "kosdaq" ? "/svc/apis/sto/ksq_bydd_trd" : "/svc/apis/sto/stk_bydd_trd";
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(`${KRX_BASE}${path}?basDd=${encodeURIComponent(basDd)}`, {
    headers: { AUTH_KEY: apiKey },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`KRX ${market} ${basDd}: HTTP ${res.status}`);
  const issues = parseKrxSnapshot(await res.json());
  // SECT_TP_NM filters out SPAC/ETF-ish sections implicitly? No — drop obvious non-common issues by name.
  const commons = issues.filter((i) => !/스팩|SPAC/i.test(i.name));
  return commons.sort((a, b) => b.marketCap - a.marketCap).slice(0, topN);
}
