/**
 * Symbol → filing-id resolvers, cached locally.
 *
 * - US ticker → CIK: SEC company_tickers.json (public, UA required)
 * - KR 6-digit stock code → 8-digit DART corp_code: corpCode.xml (a ZIP with
 *   one deflate entry — inflated with built-in zlib, no unzip dependency;
 *   ported from the lab's resolver)
 *
 * Both cache to .data/resolvers/ so a universe rebuild does not refetch.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import zlib from "node:zlib";

const SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const DART_CORPCODE_URL = "https://opendart.fss.or.kr/api/corpCode.xml";
const FETCH_TIMEOUT_MS = 30_000;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Pure parser: SEC company_tickers.json → UPPERCASE ticker → 10-digit CIK. */
export function parseSecTickers(json: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof json !== "object" || json === null) return out;
  for (const value of Object.values(json as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null) continue;
    const row = value as { ticker?: unknown; cik_str?: unknown };
    if (typeof row.ticker === "string" && (typeof row.cik_str === "number" || typeof row.cik_str === "string")) {
      out[row.ticker.toUpperCase()] = String(row.cik_str).padStart(10, "0");
    }
  }
  return out;
}

/** Pure parser: corpCode.xml → 6-digit stock code → 8-digit corp_code (listed only). */
export function parseCorpCodeXml(xml: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /<list>([\s\S]*?)<\/list>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const corp = /<corp_code>\s*(\d{8})\s*<\/corp_code>/.exec(m[1]!)?.[1];
    const stock = /<stock_code>\s*(\d{6})\s*<\/stock_code>/.exec(m[1]!)?.[1];
    if (corp && stock) out[stock] = corp;
  }
  return out;
}

/** Inflate the first (single) entry of a ZIP buffer using zlib. */
export function unzipFirstEntry(buf: Buffer): string {
  if (buf.length < 30 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error("not a ZIP local file header");
  const method = buf.readUInt16LE(8);
  const compSize = buf.readUInt32LE(18);
  const nameLen = buf.readUInt16LE(26);
  const extraLen = buf.readUInt16LE(28);
  const dataStart = 30 + nameLen + extraLen;
  const comp = compSize > 0 ? buf.subarray(dataStart, dataStart + compSize) : buf.subarray(dataStart);
  const raw = method === 0 ? comp : zlib.inflateRawSync(comp);
  return raw.toString("utf8");
}

function readCache(path: string): Record<string, string> | null {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Record<string, string>) : null;
}

function writeCache(path: string, map: Record<string, string>): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(map), "utf8");
}

/** Ticker→CIK map, cached. Fail-closed on missing EDGAR_USER_AGENT. */
export async function loadCikMap(cachePath: string, opts: { fetchImpl?: FetchLike } = {}): Promise<Record<string, string>> {
  const cached = readCache(cachePath);
  if (cached) return cached;
  const userAgent = process.env.EDGAR_USER_AGENT?.replace(/^"|"$/g, "");
  if (!userAgent) throw new Error("EDGAR_USER_AGENT is not set — CIK resolution fails closed");
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(SEC_TICKERS_URL, {
    headers: { "user-agent": userAgent },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`SEC company_tickers: HTTP ${res.status}`);
  const map = parseSecTickers(await res.json());
  writeCache(cachePath, map);
  return map;
}

/** Stock-code→corp_code map, cached. Fail-closed on missing DART_API_KEY. */
export async function loadCorpCodeMap(cachePath: string, opts: { fetchImpl?: FetchLike } = {}): Promise<Record<string, string>> {
  const cached = readCache(cachePath);
  if (cached) return cached;
  const apiKey = process.env.DART_API_KEY;
  if (!apiKey) throw new Error("DART_API_KEY is not set — corp-code resolution fails closed");
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(`${DART_CORPCODE_URL}?crtfc_key=${apiKey}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`DART corpCode: HTTP ${res.status}`);
  const map = parseCorpCodeXml(unzipFirstEntry(Buffer.from(await res.arrayBuffer())));
  writeCache(cachePath, map);
  return map;
}
