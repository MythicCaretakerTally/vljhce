# Gap closure — research, wiring, and the graph plan (2026-08-04)

Status of the ten analyst-grade gaps disclosed in the README/console, after a
feasibility investigation: **5 wired, 1 partial (path confirmed), 4 deferred with
named reasons.** Every wired item preserves the audited graph properties (§3).

## 1. Research → decision per gap

| # | gap | investigation result | decision |
|---|---|---|---|
| 1 | Valuation breakdown (gordon-v1 margin >100% at low B/P) | Residual-income identity `P/B = 1 + (ROE−wacc)/(wacc−g)` is well-defined exactly where Gordon broke, and uses the company's ACTUAL ROE instead of a synthetic margin | **WIRED — formulaVersion ri-v2** (registered change). Gordon E/P kept as the fallback below P/B ≈ 1; the zero-growth ROE is still reported but carries an explicit `impliedRoePlausible` flag |
| 2 | No revenue / margin data | Both filing sources carry a parseable top line: DART `ifrs-full_Revenue`/`ifrs_Revenue`, EDGAR `RevenueFromContractWithCustomerExcludingAssessedTax`→`Revenues`→`SalesRevenueNet` | **WIRED** — `FundamentalPoint.revenue` (nullable, legacy-compatible), metrics gain `netMargin` and `revenueGrowth`. NOT a screen gate: a new factor enters the screen only after the pre-registered FDR path (C1) |
| 3 | No disclosure titles | DART `list.json` (report_nm + rcept_dt) and EDGAR `submissions/CIK` (form + primaryDocDescription + filingDate) are cheap, keyed/UA-only JSON | **WIRED** — both merge into the NewsStore as `dart-filing`/`edgar-filing` items, so PIT, the event radar (Korean keywords hit 유상증자/소송/합병 directly), and reflection-rate calibration apply unchanged. Official titles are citable as [Actual] |
| 4 | No macro/market regime | Computable from OUR OWN price store: breadth (% of universe above its 200d average) + median 12-1 momentum per market — no new keys, no third-party regime opinions | **WIRED** — `market-regime.ts` (D, T0 context): masthead chips + debate evidence line. Never a gate |
| 5 | Shallow reflection-rate samples | Sample base was 3 symbols because news was fetched for survivors only | **WIRED** — ingest now fetches news for ALL 216 universe symbols every run; the calibration table grows with each ingest |
| 6 | No quarterly financials | Paths confirmed: DART `fnlttSinglAcntAll` accepts reprt_code 11013 (Q1) / 11012 (H1) / 11014 (Q3) with `thstrm_amount` per-period; EDGAR companyfacts ALREADY contains 10-Q rows (fp Q1–Q3) in the JSON we fetch — parsing is free | **PARTIAL — deferred by YAGNI**: a QuarterlyStore lands together with its consumer (the quarterly checkpoint-verification job in MonitorDaemon), not before. Design: narrow schema {fiscalDate, availabilityTs, netIncome, revenue}, availability = filing date (US) / quarter-end + 45d (KR) |
| 7 | No consensus estimates | Yahoo quoteSummary now requires cookie/crumb (unreliable); no free, dependable source found. Paid options: FMP, Refinitiv, Alpha Vantage (limited) | **DEFERRED** — requires a paid-data decision by the owner. Until then the debate argues implied-vs-demonstrated, never implied-vs-street |
| 8 | No filing full text / segments | XBRL segment axes + full-text parsing is a large sub-project | **DEFERRED** — disclosure TITLES (gap 3) cover the event-detection need first |
| 9 | No live quotes (Toss) | AEL's tossctl integration is portable | **DEFERRED to live transition** — paper marking uses daily closes by design; going live is a registered T4 change anyway |
| 10 | No full-workflow backtest / registration doc | Registration doc is a human pre-commitment written at paper-book start (C3); the backtest needs the replay harness ported | **DEFERRED — sequenced**: registration doc is the next gate before any paper order |

## 2. What the wires changed in the first re-run

Recorded in web/data.json after re-running the investigation on real data — see
the console. Notably ri-v2 replaced the mathematically-impossible implied-margin
readouts with finite, citable growth figures, and disclosure titles began
feeding the event radar as [Actual] items.

## 3. Graph plan — additions and preserved properties

New nodes/edges (reflected in the README engine graph):

```
GoogleNews ─▶ NewsStore ◀─ DartList / EdgarSubmissions   (new disclosure edges)
PriceStore ─▶ MarketRegime [D, T0] ─▶ DebateDesk evidence + masthead
FundamentalStore ─▶ (revenue → netMargin/revenueGrowth metrics) ─▶ ScreenEngine table (values only, no new gate)
ExpectationEngine: formulaVersion gordon-v1 → ri-v2 (node unchanged, contract bumped)
[planned] QuarterlyStore ─▶ MonitorDaemon checkpoint job (lands with its consumer)
```

Property check after wiring (same audit as README §Graph-engineering):

- All new nodes are **stores or T0/D analyzers**; every new edge terminates in
  S4 evidence, the masthead, or the factor table — none reaches S6/S7/S8.
- The ND subgraph's out-degree is unchanged; PolicyGate still dominates every
  execution path; S7 remains the unique articulation point.
- Import-graph re-scan: `src/analysis/` and the new adapters import nothing
  from `src/exec/` or `src/orders/` — still zero bypass edges.
- New data enters through the same fail-closed adapter pattern (named caveats,
  never silent), so the "no silent gaps" invariant extends to the new sources.
