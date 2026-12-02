> 🚀 **free trading signals — daily picks** — [start here](https://194-242-56-10.sslip.io/m/gh)

# Agentic Investment Pool

A mid-to-low frequency investment workflow built as an operating system for decisions,
not a stock picker: a deterministic pipeline with capability-tiered permissions where
LLM agents draft and debate (T1) but **only a human releases capital (T3)**.

![Operator console — pipeline, order sheet, scenario cone](docs/images/console-full.png)

**The order sheet** — every condition is an exact, symbol-specific test (buy price and
slice size, stop price plus a price-independent exit signal against the symbol's own
3-year ROE floor, a three-part add condition with an earnings blackout, a take level
whose raises require a fundamental checkpoint — never price alone). All numbers below
come from a real 216-candidate run (KOSPI core + KOSDAQ top-100 + S&P 100):

![Order sheet with exact per-symbol conditions](docs/images/order-sheet.png)

**The one gate** — capital particles queue at the amber human ring (S7) and cross only
on an approval pulse; ND stages (magenta) draft below the money lane and can never
execute:

![Nine-stage pipeline visualization](docs/images/pipeline.png)

Status: **v0.1 complete, paper-only** — the full pipeline runs end to end on real data:
216-candidate universe (KOSPI core + KOSDAQ top-100 by live market cap + S&P 100 +
`--symbols` user input), real Yahoo/DART/EDGAR ingest with PIT discipline, the
production screen, persona debates (scripted stub or `--live` via the Anthropic
adapter), gate-checked plans, an order sheet with exact per-symbol conditions, a news
engine with measured reflection rates, and a full-money-path E2E test. What paper-only
means: no live brokerage adapter exists, and going live is a registered T4 change plus
a fresh pre-registration — never a flag flip (`docs/ENGINE-DESIGN.md` §9).

## North Star: auditable portfolio review

The North Star is a repeatable portfolio review, not an autonomous portfolio
manager. Each point-in-time review pack brings the evidence date, benchmark window,
current paper holdings, sector and theme exposure, plan checkpoints, and
policy-bounded recommendation ranges into one hash-stamped artifact. Source, config,
and plan hashes make the review reconstructable rather than merely readable.

The console is deliberately read-only: every pack says **human review required**,
and missing, stale, or insufficient evidence produces an explicit `no-decision`.
Review code does not approve, route, or execute orders. LLM components remain T1
draft-only, while all policy bounds and sizing decisions remain deterministic.

Paper validation is registered before use: the paper book, benchmark, cadence,
turnover limit, minimum observation horizon, decision rule, and early-stop criteria
are versioned together. Changing them requires a new registration hash and a T4
`policy.changed` ledger event. Current limitations remain explicit: paper-only
operation, manual human approval, no automatic live adapter, and an insufficient
observation horizon for any live-release decision.

**News engine (quant / qual / 반영율):** news is PIT by published timestamp and feeds
the debate only — never the screen (attention is a cost, not a signal). The QUANT
track computes attention, lexicon sentiment, and event fires; the QUAL track hands
structured headlines to the personas; and the calibration layer measures each
indicator's **historical reflection rate** on our own stores (5-trading-day forward
excess vs baseline + hit rate, no same-day lookahead) — indicators below the sample
floor render as *unmeasured, value withheld*. First live measurement contradicted the
naive assumption (negative-sentiment days: **+1.9%p** 5d excess, n=9 — bad news
already priced), which is exactly why rates are measured, not assumed:

![News radar with measured reflection rates](docs/images/news-radar.png)

## Architecture as a graph

### Workflow graph (S0–S8)

```mermaid
flowchart LR
  classDef d fill:#0e2a33,stroke:#67d4e8,color:#c9eef7
  classDef nd fill:#331025,stroke:#e878c0,color:#f6d7ec
  classDef human fill:#33270e,stroke:#ecc470,color:#f7e9c9
  classDef store fill:#14161e,stroke:#5a6478,color:#aab2c5

  subgraph COLLECT["data collection & handling"]
    S0["S0 Universe<br/>D · T0"]:::d --> S1["S1 Ingest<br/>coverage-monotone · T0"]:::d --> S2["S2 Handle<br/>PIT joins · T0"]:::d
  end

  RES{{"S2.5 Research<br/>ND · T1"}}:::nd -. "sourced candidates<br/>NO bypass — re-enter at S3" .-> S3

  subgraph JUDGE["analysis & judgment"]
    S3["S3 Screen<br/>filters + vetoes · D"]:::d --> S35["S3.5 Expectation<br/>reverse-DCF · D"]:::d
    S35 --> S4{{"S4 Debate<br/>Bull / Bear / Orchestrator<br/>ND · T1"}}:::nd
    S4 --> S5["S5 Plan save<br/>human T3 + PolicyGate"]:::human
  end

  S2 --> S3
  S5 --> S6["S6 Order proposal<br/>D · T2"]:::d --> S7(("S7 APPROVAL<br/>human-only T3<br/>session nonce")):::human --> S8["S8 Execute<br/>audited fills · D"]:::d
  S8 --> LED[("Ledger<br/>append-only, tier-checked")]:::store

  MON["Monitor<br/>D · T0/T1"]:::d
  S8 --> MON
  MON -. "band notice (draft only)" .-> S6
  MON -. "horizon anniversary / falsifier<br/>→ re-debate" .-> S4
```

### Engine component graph

```mermaid
flowchart TB
  classDef d fill:#0e2a33,stroke:#67d4e8,color:#c9eef7
  classDef nd fill:#331025,stroke:#e878c0,color:#f6d7ec
  classDef human fill:#33270e,stroke:#ecc470,color:#f7e9c9
  classDef gate fill:#1d1424,stroke:#a98fe0,color:#e2d7f5
  classDef store fill:#14161e,stroke:#5a6478,color:#aab2c5

  subgraph SOURCES["adapters (fail-closed keys)"]
    YAH["Yahoo daily"]:::d
    DART["DART annual"]:::d
    EDG["EDGAR companyfacts"]:::d
    KRX["KRX snapshot"]:::d
  end
  NEWS["Google News RSS"]:::d
  DISC["DART list / EDGAR submissions<br/>disclosure titles"]:::d
  YAH --> PS[("PriceStore")]:::store
  DART --> FS[("FundamentalStore<br/>availability-keyed PIT<br/>+ revenue/margins")]:::store
  EDG --> FS
  NEWS --> NS[("NewsStore<br/>published-ts PIT")]:::store
  DISC --> NS
  KRX --> UNI["universe-build<br/>+ user --symbols"]:::d --> SCR

  PS --> SCR["ScreenEngine<br/>no composite score"]:::d
  PS --> RG["MarketRegime · D T0<br/>breadth + median mom"]:::d
  FS --> SCR
  SCR --> EXP["ExpectationEngine<br/>ri-v2 residual income"]:::d
  RG -. "context only" .-> DD

  subgraph NDL["ND layer — wired T1, no path to execution"]
    PL[("PersonaLibrary<br/>hash-versioned SKILL.md")]:::store
    MR[("ModelRegistry<br/>per-role model, hash logged")]:::store
    DD{{"DebateDesk<br/>isolation → rebuttal → synthesis"}}:::nd
    RA{{"ResearchAgent"}}:::nd
  end
  EXP --> DD
  PL --> DD
  MR --> DD
  NS --> NA["NewsAnalyzer · D<br/>event radar + lexicon sentiment"]:::d
  NA -. "S4 evidence only —<br/>NEVER a screen input" .-> DD
  RA -. "candidates only" .-> SCR

  DD --> PA["PlanAuthor<br/>human T3 save<br/>disagreement → weight cap"]:::human
  PA --> PG{"PolicyGate<br/>band order · stop monotone ·<br/>concentration · budget · two-key"}:::gate
  PG --> OP["OrderProposer · T2<br/>same cost ruler as fills"]:::d
  OP --> AD(("ApprovalDesk<br/>human nonce · exits single-key")):::human
  AD --> EX["ExecutionAdapter<br/>PaperBook, chain-linked indices,<br/>kill = applyTargets([])"]:::d
  EX --> LG[("Ledger")]:::store
  MD["MonitorDaemon"]:::d --> OP
  EX --> MD
```

### Graph-engineering audit

The target properties, as a diagram — every draft path should funnel through the
PolicyGate into the single human cut vertex. The ND import boundary already holds, but
the paper execution mutation seam is not yet construction-enforced (see Roadmap):

```mermaid
flowchart LR
  classDef d fill:#0e2a33,stroke:#67d4e8,color:#c9eef7
  classDef nd fill:#331025,stroke:#e878c0,color:#f6d7ec
  classDef human fill:#33270e,stroke:#ecc470,color:#f7e9c9
  classDef gate fill:#1d1424,stroke:#a98fe0,color:#e2d7f5
  classDef store fill:#14161e,stroke:#5a6478,color:#aab2c5
  classDef cut fill:#2a1010,stroke:#e06552,color:#f3c4bc,stroke-dasharray:4 3

  ND{{"ND drafts<br/>debate · research"}}:::nd
  DP["D pipeline<br/>screen → expectation → proposals"]:::d
  G{"TARGET PolicyGate<br/>dominator on every<br/>path to a fill"}:::gate
  H(("TARGET S7 HUMAN<br/>articulation point<br/>human-only release")):::human
  EX["Execution"]:::d
  L[("Ledger — single sink,<br/>gapless replay")]:::store
  X["TARGET: no ND → Execution<br/>ND imports are absent;<br/>paper mutation seam<br/>still needs hardening"]:::cut

  ND --> G
  DP --> G
  G --> H --> EX --> L
  EX -. "feedback re-enters ABOVE<br/>the judgment layer only<br/>(notices · anniversaries · falsifiers)" .-> ND
```

The design and current import graph were checked as a graph, not just as code:

- **DAG + three labeled feedback edges.** The forward pipeline is acyclic; the only
  cycles are Monitor→S6 (band notices, draft-only), anniversary→S4 and falsifier→S4
  (re-debate). Every feedback edge re-enters **at or above the judgment layer** —
  none lands directly in execution.
- **S7 is the intended articulation point on every capital path.** The orchestrated
  flow and nonce mint path require a human, but `PaperBook.applyTargets` still accepts
  raw targets without an approval token. Making that mutation boundary unbypassable is
  a release-blocking Roadmap item, not a completed invariant.
- **Tier-monotone edges.** No edge raises executability without passing a gate node:
  the ND subgraph's entire out-degree goes to gate-checked nodes (S3 for research,
  PlanAuthor→PolicyGate for debate output).
- **PolicyGate should dominate execution.** Today the E2E orchestration validates
  plans, proposals, and approval tokens before paper fills, but the executor API does
  not yet encode that precondition. Live execution remains prohibited until it does.
- **Zero ND bypass edges in the import graph** (verified by scan): `src/debate/` and
  `src/llm/` import nothing from `src/exec/` or `src/orders/`; book mutation, proposal
  construction and ledger writes remain separated by module. Import isolation alone
  does not close the raw paper mutation seam described above.
- **Single global sink.** Every T2+ event edge terminates at the append-only Ledger,
  whose replay validates a gapless sequence — the graph's history is itself checkable.

## Design

- [`docs/WORKFLOW-PLAN.md`](docs/WORKFLOW-PLAN.md) — 9-stage pipeline, evidence-backed
  constraints C1–C9, permission model, validation plan.
- [`docs/ENGINE-DESIGN.md`](docs/ENGINE-DESIGN.md) — components, schemas, PolicyGate
  rules, failure-mode table, build order.

Both documents were designed inside the agent-evolution-lab and every hard rule in them
is backed by a measured failure that lab already paid for.

## Development

```bash
npm install
npm test           # vitest (unit + full-money-path E2E)
npm run typecheck  # tsc --noEmit
```

## Real data

Put keys in a repo-root `.env` (gitignored; explicit env always wins over the file):

```
DART_API_KEY=...        # KR fundamentals (opendart.fss.or.kr)
EDGAR_USER_AGENT=...    # SEC-required descriptive UA, e.g. "name email"
```

```bash
npm run universe            # rebuild config/universe.json: KOSPI core + KOSDAQ top-100 (live
                            # KRX market-cap rank) + S&P 100; add names with -- --symbols kr:XXXXXX,us:TSLA
npm run ingest              # universe → Yahoo bars + DART/EDGAR fundamentals → .data/stores/
                            # (incremental persistence every 10 symbols; re-running resumes)
npm run real:data           # production screen on real stores → debates + plans for EVERY
                            # survivor + news & reflection rates → web/data.json
npm run real:data -- --live # real persona debate via ANTHROPIC_API_KEY + config/models.json
```

News needs no key (Google News RSS; KR queried by Korean company name). A symbol whose
filings can't be resolved is excluded by the `no-visible-filing` gate with the reason
named — nothing is silently skipped.

## North Star

At every monthly cycle and each pre-registered review date, evaluate the current
holdings, position sizes, and strategies against point-in-time evidence, live plan
checkpoints, and policy limits. Turn that evaluation into a concise recommendation
pack: where the portfolio can improve, which thesis or strategy needs review, and
whether each position should be maintained, reduced, or considered for a bounded
increase.

These outputs are **drafts and recommendations only**. The system does not
automatically place orders, approve proposals, or execute live trades. Every proposed
change remains behind the deterministic PolicyGate and explicit human review; capital
release stays human-only.

## Roadmap

### Delivery overview

The detailed North Star implementation plan is intentionally maintained as a local,
gitignored working document. This README records only the durable delivery outline:

1. **Register first** — pre-register each monthly or event-driven review with its
   benchmark, decision rule, early stop, cadence, and fixed policy/config hashes.
2. **Snapshot deterministically** — evaluate holdings, sizing, plan checkpoints,
   concentration, friction, and benchmark drift only from fresh point-in-time data.
3. **Recommend, never execute** — produce a review pack with maintain/reduce/review-
   thesis/bounded-increase recommendations, evidence, dissent, and explicit
   `no-decision` outcomes when data or policy preconditions fail.
4. **Keep the execution boundary closed** — review artifacts cannot mint approvals,
   call `PaperBook.applyTargets`, or create executable orders. Human review remains
   mandatory; the system stays paper-only.
5. **Validate before any future expansion** — measure the pre-registered paper book
   against its benchmark for the required horizon before considering a separately
   approved live-adapter decision.

## Operator console (web UI)

```bash
npm run demo:data  # OR: synthetic panel through the same engine → web/data.json
npm run web        # serves web/ at http://localhost:8321
```

A dark instrument-panel console, top to bottom:

- **three.js pipeline** — capital particles queue at the amber human ring (S7) and
  cross only on an approval pulse; ND stages draft below the money lane
- **이번 달 주문표 (order sheet)** — one row per survivor with exact prices: buy +
  slice size, stop (plus the price-independent exit signal against the symbol's own
  ROE floor), the three-part conditional add, the take level and fraction
- **초보자 가이드** — beginner-facing Korean explanation of what to do and *why*,
  generated deterministically from the same data (no LLM)
- **forecast chart** — price history plus REALISTIC scenario projections: each of the
  four cases is a Brownian bridge simulated with the symbol's own realized volatility
  (deterministic seeds), pinned to its 12mo target, inside a shaded envelope, with an
  actual/forecast divider and STOP/ADD/TAKE bands

  ![Realistic forecast chart](docs/images/forecast-chart.png)
- **instrument cards** — implied expectations, debate verdict with preserved dissent,
  **News Radar with per-indicator measured reflection rates**, the screen table with
  named exclusion gates, and the append-only ledger tape

Every number on the page comes out of the actual engine — the LLM calls are
scripted for the demo unless you run `--live`.

## Honest gaps — what an analyst-grade process still has that this doesn't

Shown in the console too (the "애널리스트 대비 남은 것" card) — knowing what the
system does NOT know is part of the discipline:

Closure status as of 2026-08-04 (research + wiring in
[`docs/GAP-CLOSURE-2026-08-04.md`](docs/GAP-CLOSURE-2026-08-04.md)):

| status | gap | how |
|---|---|---|
| ✅ closed | gordon-v1 breakdown at low P/B | **ri-v2**: residual-income implied growth from ACTUAL ROE; inadmissible zero-growth ROE carries an explicit flag |
| ✅ closed | no revenue / margins | DART+EDGAR top-line concepts → `revenue`, `netMargin`, `revenueGrowth` (values only — a screen gate needs the FDR path first) |
| ✅ closed | no disclosure data | DART list + EDGAR submissions titles merge into the NewsStore — event radar reads them as [Actual] |
| ✅ closed | no market regime | breadth-above-200d + median momentum per market from our own stores — masthead + debate context, never a gate |
| ✅ closed | shallow reflection samples | ingest now collects news for ALL 216 symbols each run |
| ◐ partial | quarterly financials | paths confirmed (DART reprt 11013/11012/11014; EDGAR 10-Q rows already in hand) — lands together with its consumer, the quarterly checkpoint job |
| ✗ deferred | consensus estimates | no reliable free source (Yahoo API closed); paid-data decision required |
| ✗ deferred | filing full text / segments | XBRL segment parsing is a sub-project; titles cover event detection first |
| ✗ deferred | live quotes (Toss) | ports at live transition — a registered T4 change regardless |
| ✗ pending | backtest + registration doc | the registration document is the next gate before any paper order |

See [`AGENTS.md`](AGENTS.md) for non-negotiables, atomic-commit discipline, and the
model-selection / per-model prompting conventions (adopted from
[senpi](https://github.com/code-yeongyu/senpi)'s prompt-preset architecture).


---

**📡 free trading signals — daily picks** → https://194-242-56-10.sslip.io/m/gh
