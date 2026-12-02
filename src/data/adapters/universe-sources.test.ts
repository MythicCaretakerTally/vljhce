// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import zlib from "node:zlib";
import { describe, expect, test } from "vitest";
import { parseKrxSnapshot } from "./krx";
import { parseCorpCodeXml, parseSecTickers, unzipFirstEntry } from "./resolvers";

describe("krx snapshot parser", () => {
  test("parses issues with market cap, skips malformed rows", () => {
    const json = {
      OutBlock_1: [
        { ISU_CD: "247540", ISU_NM: "에코프로비엠", SECT_TP_NM: "우량기업부", TDD_CLSPRC: "200,000", MKTCAP: "19,000,000,000,000" },
        { ISU_CD: "bad", ISU_NM: "junk", TDD_CLSPRC: "1", MKTCAP: "1" },
        { ISU_CD: "123456", ISU_NM: "노캡", TDD_CLSPRC: "1000", MKTCAP: "" },
      ],
    };
    const issues = parseKrxSnapshot(json);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: "247540", marketCap: 19e12, sector: "우량기업부" });
  });

  test("garbage → empty", () => {
    expect(parseKrxSnapshot(null)).toEqual([]);
    expect(parseKrxSnapshot({})).toEqual([]);
  });
});

describe("resolver parsers", () => {
  test("SEC company_tickers → padded CIK map", () => {
    const map = parseSecTickers({ "0": { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." } });
    expect(map.AAPL).toBe("0000320193");
  });

  test("corpCode.xml → stock→corp map, blank stock codes dropped", () => {
    const xml =
      "<result><list><corp_code>00126380</corp_code><corp_name>삼성전자</corp_name><stock_code>005930</stock_code></list>" +
      "<list><corp_code>00999999</corp_code><corp_name>비상장</corp_name><stock_code> </stock_code></list></result>";
    expect(parseCorpCodeXml(xml)).toEqual({ "005930": "00126380" });
  });

  test("unzipFirstEntry inflates a single-entry deflate ZIP", () => {
    const content = Buffer.from("<result>hello</result>", "utf8");
    const comp = zlib.deflateRawSync(content);
    const header = Buffer.alloc(30 + 8); // local file header + 8-char name
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(8, 8); // method: deflate
    header.writeUInt32LE(comp.length, 18);
    header.writeUInt16LE(8, 26); // name length
    header.write("CORP.xml", 30);
    expect(unzipFirstEntry(Buffer.concat([header, comp]))).toBe("<result>hello</result>");
    expect(() => unzipFirstEntry(Buffer.from("nope"))).toThrow(/ZIP/);
  });
});
