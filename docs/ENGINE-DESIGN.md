# Investment Workflow — engine design

**Date:** 2026-07-31 · local-only (gitignored) · status: **DESIGN ONLY — nothing here is implemented**
Companion: [INVEST-WORKFLOW-PLAN-2026-07-31.md](INVEST-WORKFLOW-PLAN-2026-07-31.md) (pipeline, stages, permission tiers)

---

## 1. Component map

```
                 ┌───────────────────────────── T0/T1 (read/analyze) ─────────────────────────────┐
                 │                                                                                │
  DataPlane ──▶ Handler ──▶ ResearchAgent ─┐                                                      │
  (reuse AEL)   (PIT/fresh)  [ND, T1]      ▼                                                      │
                 │          ScreenEngine ──▶ ExpectationEngine ──▶ DebateDesk ──▶ PlanAuthor ─┐    │
                 │            [D]              [D]              Bull/Bear/Orchestr. [ND→D,T1] │    │
                 │                                                   [ND, T1]                 │    │
                 │                                                                              ▼   │
                 │                                                             PolicyGate [D] ── refuses ─┤
                 │                                                                              │   │
                 └──────── MonitorDaemon [D, T0/T1] ──▶ OrderProposer [D, T2] ──▶ ApprovalDesk [HUMAN, T3]
                                                                        │                   │
                                                                        ▼                   ▼
                                                              ExecutionAdapter [D] ◀── ApprovalToken
                                                                        │
                                                                  Ledger (append-only)
```

Every arrow that crosses a tier boundary goes through a **capability check** (§5). The ND boxes can
only ever write T1 artifacts (theses, draft plans, sourced candidates); nothing they emit is
executable. `ResearchAgent` and `ExpectationEngine` were added 2026-08-01 in response to external
review (§9): the former is ND/T1 sourcing that still must clear `ScreenEngine`; the latter is D and
sits BEFORE `DebateDesk` so both chairs argue against the same computed number instead of each
inventing their own.

---

## 2. Data plane — reuse map (the user's directive: keep AEL's data set, live quotes included)

| source | role | AEL asset reused | notes |
|---|---|---|---|
| Yahoo | KR/US daily OHLCV history | `importer-kr.ts` / `importer-us.ts`, datastore | 503 KR + 517 US names today |
| Toss (tossctl) | KR/US **live quotes** | `MarketSource`, `krwPrice` | execution/marking only, never a decision driver |
| Binance | coin OHLCV + live | `importer-crypto.ts` | only if a coin sleeve is registered |
| **DART** | KR fundamentals → **EPS(E/P), ROE, PBR(B/P)** | `dart-fundamentals.ts` + `fundamental-metrics.ts` | already computes roe/roa/netMargin/accruals/assetGrowth/E/P/B/P with `fiscalAvailabilityMs` PIT discipline |
| **EDGAR** | US fundamentals, same metrics | `edgar-us-fundamentals.ts` → same `computeFundamentalMetrics` | one metric pipeline for both markets |
| KRX | market breadth | existing client | context only (T0) |
| BOK ECOS | KR macro | existing client | context only (T0) |
| FX | USD/KRW | `getUsdKrw` + `fxProvisional` guard | boot-fallback guard is mandatory (the 1300-vs-1462 lesson) |

Datastore invariants carried over, now guaranteed at the store level: coverage-monotone merges
(`importSeries` post-`7b160fd`), freshness ceilings (`freshness.ts`), gap counting, content digests.

**NewsStore + NewsAnalyzer (implemented 2026-08-02):** dated news per (market, symbol) via a
keyless Google News RSS adapter (KR queries by company name in Korean, US by ticker), PIT by
PUBLISHED timestamp — undated items are unconstructible (C5 applies to prose). `NewsAnalyzer` is
pure D: keyword event taxonomy (M&A / regulatory / litigation / offering / guidance / earnings /
insider, rumor-vs-announced by wording, EN+KR) and a lexicon net-sentiment in [-1,1] that the
debate may cite only as [Estimated]. **Authority: S4 debate evidence + T0 monitor context ONLY —
news never gates the S3 screen and never sizes a position (C1: attention is a cost, not a
signal).** Fetched at build time for screen survivors; a fetch failure is logged and the debate
proceeds with the gap visible, never silently backfilled.

**News engine structure (redesigned 2026-08-03): two tracks + a reflection-rate layer.**
- *QUANT track (D)* — `analyzeNewsQuant`: attention counts, lexicon sentiment, event fires. Pure
  numbers, deterministic, never a gate.
- *QUAL track (S4-bound)* — `buildNewsQualPack`: structured headlines and event snippets
  (rumor/announced) handed to the debate for PERSONA interpretation — prose is never D-scored.
- *Reflection-rate calibration (반영율, D)* — `news-calibration.ts`: for each indicator
  (sent-positive/negative, attention-burst, announced event categories), measure ON OUR OWN
  STORES what actually followed a fire: mean forward excess return vs the symbol's unconditional
  baseline and hit rate over a 5-trading-day horizon, fires deduped per indicator-day, forward
  window starting at the NEXT bar (no same-day lookahead). The measurement TRAVELS WITH the
  signal: debate evidence and the console show each fired indicator's measured rate and sample
  count, and an indicator below the sample floor is rendered **UNMEASURED — value withheld**
  (never a fabricated prior; the frozen-data/loose-stats lesson). Calibration informs judgment
  only: it never gates the screen and never sizes (C1). First live measurement immediately paid
  for itself: negative-sentiment days measured a POSITIVE +1.9%p 5d excess (n=9, hit 67%) —
  opposite the naive assumption — while announced guidance events measured −0.8%p (n=15).

**New in this design:** a `FundamentalStore` — per (market, symbol) time-series of
`FundamentalPoint`s keyed by *availability* timestamp, persisted like the OHLCV datastore. Today the
fundamental fetch runs inside sweep scripts; the workflow needs it as a first-class, refreshed store
with the same staleness surface the price data has. The store also unlocks GP/A and Piotroski
F-score, both 401-data-gated when last attempted (2026-06-21), as screen-validation candidates.

---

## 3. Core schemas

### 3.1 HorizonPlan — the central object

```ts
interface HorizonPlan {
  symbol: string;
  market: "kr" | "us" | "coin";
  planHash: string;            // sha256 of the canonical plan — stamped into every derived order
  thesisId: string;            // the S4 thesis this plan implements
  universeVersion: string;     // which universe file the decision saw
  entry: { ts: number; price: number; weightPct: number };  // weight of BOOK value, not cash
  horizons: HorizonRow[];      // exactly 5 rows: 3, 6, 12, 24, 36 months
  addTranchesMax: number;      // policy-bounded (e.g. ≤ 3)
  maxWeightPct: number;        // hard cap after all adds
  createdBy: "human";          // ND may draft; only a human-owned save creates
  approvedTs: number | null;
}

interface HorizonRow {
  months: 3 | 6 | 12 | 24 | 36;
  stopLossPct: number;         // STOP — vs entry (adds re-anchor a blended basis, never widen the stop)
  addBelowPct: number | null;  // ADD — draw-down level that triggers an ADD proposal (null = no adds)
  waitBand: [number, number];  // WAIT — return band where the correct action is nothing
  takeProfitPct: number | null;// TAKE — partial/full take level; null = hold through
  takeFraction: number;        // fraction of position the TAKE proposal sells (1 = full)
  thesisCheckpoint: string;    // what must be TRUE in the business at this horizon (falsifiable, S4)
}
```

**PolicyGate validation (D), refuses on violation — limits fail closed:**
- `stopLossPct` monotone: a later revision may only tighten (raise) the stop, never lower it.
- `addBelowPct > stopLossPct` (an add can never sit below the stop) and adds ≤ `addTranchesMax`.
- Weight math: `entry.weightPct × (1 + addTranchesMax tranches) ≤ maxWeightPct ≤ global per-name cap`.
- `takeProfitPct` may increase only when a fundamental checkpoint upgraded — a price-only raise is refused.
- The 36-month row MUST have `takeProfitPct !== null` or an explicit terminal review — the dead-money rule.
- Horizon rows must be internally consistent (a 6mo stop cannot be looser than the 3mo stop).
- **Band completeness:** `STOP < ADD ≤ WAIT ≤ TAKE` totally orders the price axis per row; any
  interval not claimed by another band resolves to WAIT — no price can sit in an undefined state.
- **Earnings blackout:** ADD proposals are refused in the [−5, +2] trading-day window around a
  scheduled earnings date; a gap THROUGH the stop band fires at the next tradable price (the gap
  policy is fixed at entry — a gap never converts a stop into a re-debate).
- **Re-entry cooldown:** a symbol with a STOP execution in the last 6 months is unconstructible as a
  new entry unless its fresh DebateRecord shows BOTH chairs proposing entry (the stricter bar).
- **Concentration:** per-name cap + per-sector cap + aggregate factor-tilt cap (total momentum
  exposure of the book) + **theme-exposure cap** (`themeTags`, §3.1c), all fail-closed like every
  other limit.

### 3.1b ImpliedExpectations (S3.5, D) — added 2026-08-01

```ts
interface ImpliedExpectations {
  symbol: string; ts: number; screenVersion: string;
  formulaVersion: string;          // reverse-DCF formula is versioned like everything else here
  wacc: number;                    // declared cost-of-capital assumption, config-versioned
  impliedRevenueGrowthPct: number; // solved FROM the current price via E/P, P/B — not forecast
  impliedMarginPct: number;
  impliedHorizonYears: number;
  inputs: { epsToPrice: number; bookToPrice: number };
}
```

Computed once per shortlisted name, before any debate position is filed. Both `AgentPosition`s
reference the SAME `ImpliedExpectations` object — the debate argues about whether this specific,
D-computed number is right, replacing the old free-text `pricedInExpectations` string (§3.2).

### 3.1c ScenarioSet + ThemeTag — added 2026-08-01

```ts
interface ScenarioCase {
  case: "bull" | "base" | "bear" | "tail";
  probability: number;             // ND-authored; D-validated: all four sum to 1.0
  price12moTarget: number;
  thesisCondition: string;         // what must be true in this case (falsifiable)
}
type ScenarioSet = ScenarioCase[]; // exactly 4 cases, D-validated for sum=1 and price ordering

type ThemeTag = string;            // e.g. "ai-infra" | "consumer-ai" | "defense" | "energy" —
                                    // versioned taxonomy file, same governance as PersonaLibrary
```

`ScenarioSet` attaches to each `AgentPosition` and to the synthesized plan; at every horizon
anniversary the realized path is matched to the nearest case, sharpening `calibration.scored` beyond
"stop hit y/n" into "which case does this persona systematically mis-weight." `ThemeTag[]` attaches
to `DebateRecord.synthesizedPlan`; `PolicyGate` enforces a theme-exposure cap (§3.1) alongside
per-name/sector/factor-tilt caps — 38 names in one theme is one bet.

### 3.2 DebateDesk — multi-agent discussion (S4, ND, T1)

Three personas per candidate — **Bull**, **Bear**, and a **neutral Orchestrator** — run a fixed
protocol: independent positions → cross-rebuttal → synthesis. All three are T1 by wiring; the
Orchestrator's decision is final *within the ND layer* and its output is a DRAFT plan that still faces
PolicyGate + human T3.

**PersonaLibrary** (format adopted from monarchjuno/vibe-investing): each persona is a versioned
SKILL.md-format file — frontmatter (name, description), Core Principles, **Required Analysis
Sequence**, **Decision Rules** (explicit lean-bullish / lean-bearish / stay-neutral conditions),
Risk & Uncertainty Rules, **Anti-Hallucination Rules**. Stored under the workflow's `skills/personas/`
directory, hash-versioned; a persona edit is a `policy.changed`-class ledger event because it changes
who is arguing. Roles bind to persona sets at wiring time (Bull chair: Lynch+Fisher; Bear chair:
Burry+Taleb; Orchestrator: Munger+Damodaran — v1 defaults, swappable only via the versioned config).

**Model selection & per-model prompting (added 2026-08-01, senpi prompt-preset pattern):** which LLM
argues each role lives in `config/models.json` (fail-closed loader, `src/llm/model-registry.ts`);
the config hash is recorded in every DebateRecord, so a model swap is a `policy.changed`-class
registered event — same governance as a persona edit. Prompts are built by
`src/llm/prompt-preset.ts`: the persona SKILL.md is the shared core, a thin model-family tuning
block (claude-opus / claude-sonnet / claude-haiku / gpt-5 / gemini / generic fallback) is layered on
top, and the binding contracts (number tagging, expectationCritique-first, falsifier, scenario set)
are stated exactly once, shared across families. Family naming, never persona naming; unknown model
ids fall back to generic instead of failing — the persona core carries the binding rules, tuning is
an optimization.

**Evidence corpus (PIT):** debates read the S3 factor table, store-resident price/fundamental
history, filing TEXT (DART originals / EDGAR 8-K·10-K·10-Q) visible from public timestamp only, and
dated news items. Undated or future-dated text is inadmissible — C5 applies to words, not just
numbers, or the debate launders lookahead through prose.

```ts
interface AgentPosition {
  role: "bull" | "bear";
  personaId: string;                // which persona framework produced this position
  personaVersion: string;           // hash of the persona file — a prompt edit is a registered change
  impliedExpectationsRef: string;   // ts of the S3.5 ImpliedExpectations object this position argues against
  expectationCritique: string;      // MANDATORY: why that D-computed number is (or isn't) achievable —
                                    // replaces the old free-text pricedInExpectations field (2026-08-01)
  thesis: Thesis;                   // full thesis in this persona's direction (falsifier mandatory)
  scenarios: ScenarioSet;           // Bull/Base/Bear/Tail, 4 cases, D-validated (§3.1c, added 2026-08-01)
  draftPlan: HorizonPlan;           // the persona's OWN 3/6/12/24/36mo stop/add/wait/take proposal
  numberTags: Record<string, "actual" | "estimated" | "assumption">; // every quantitative claim tagged;
                                    // "actual" requires a source ref — untagged/unsourced ⇒ filing refused
  sources: { claim: string; ref: string }[];  // citations for every [Actual]
  eventRadar: { item: string; status: "rumor" | "announced" | "in-review"; ref: string }[];
  confidence: number;               // 0..1, self-reported — recorded, never used as a weight (C1-adjacent:
                                    // self-reported confidence is as gameable as trade count)
  keyRisks: string[];
}

interface DebateRecord {
  debateId: string; symbol: string; ts: number; cycle: string;   // e.g. "2026-08 monthly"
  screenVersion: string;
  positions: AgentPosition[];        // filed in isolation BEFORE any cross-reading (enforced by the
                                     // runner: rebuttal inputs are the filed artifacts, not live chat)
  rebuttals: { from: "bull" | "bear"; text: string; attacks: string[] }[];  // named targets: stop, add level, falsifier…
  decision: "pass" | "propose";
  synthesizedPlan?: HorizonPlan;     // present iff decision === "propose"
  themeTags: ThemeTag[];             // versioned taxonomy tag(s); PolicyGate enforces exposure cap (added 2026-08-01)
  rationale: string;                 // MUST address every rejected Bear falsifier by name — the
                                     // runner refuses a synthesis whose rationale skips one
  dissent: AgentPosition;            // the losing position, verbatim — the minority report
  disagreementScore: number;         // D-computed spread between the two draft plans (see below)
}
```

**`disagreementScore` (D):** normalized distance between the Bull and Bear draft plans over
(entry-worthiness, 12mo take target, 3mo stop distance, add appetite). **If either chair filed PASS
while the other proposes entry, the score is pinned to 1.0** — a contested entry always gets the
minimum cap; distance is only computed when two draft plans exist. Deterministic mapping to the
entry weight cap at plan validation: `maxEntryWeight = baseWeight × (1 − k·disagreementScore)` — wide
disagreement buys a smaller position. The debate influences sizing through this one audited, monotone
channel and no other.

**Persona calibration (D, recorded-never-used):** at each horizon anniversary a scoring job compares
each chair's ORIGINAL draft plan to the realized path (stop hit / checkpoint truth / take reached)
and appends `calibration.scored` per persona. Humans read it at persona-review time; it never feeds
sizing or synthesis — an auto-updating persona weight is the same gaming door as self-reported
confidence.

**Re-debate:** horizon anniversaries re-run the panel against realized data (thesisCheckpoint attached);
a STOP-band hit triggers an exit debate whose only allowed outcomes are "stop stands" or "stop
tightens" — loosening is unconstructible (PolicyGate).

### 3.2b Thesis (component of each position)

```ts
interface Thesis {
  thesisId: string; symbol: string; ts: number;
  screenSnapshot: Record<string, number>; // the S3 factor values it was built on (E/P, ROE, P/B, mom, vol…)
  claim: string;          // what the market misprices
  mechanism: string;      // why the gap closes
  falsifier: string;      // the observation that kills the thesis (mandatory, non-empty)
  horizonMonths: number;  // which horizon the claim lives on
  author: "human" | "llm-draft+human"; // an llm-only SAVE is impossible; personas draft, the human saves
}
```

### 3.3 OrderProposal (T2) / ApprovalToken (T3)

```ts
interface OrderProposal {
  proposalId: string; ts: number;
  planHash: string;                 // orphan proposals (no live plan) are unconstructible
  trigger: "entry" | "stop" | "add" | "take" | "band-rebalance" | "kill";
  riskDirection: "increase" | "reduce"; // derived from trigger, not chosen; "reduce" ⇒ two-key and
                                        // the order budget NEVER apply — exits are never delayed
  side: "buy" | "sell"; symbol: string; qty: number;
  expectedFrictionKrw: number;      // C2 — computed with the SAME ruler execution will charge
  budgetAfterPct: number;           // monthly turnover budget remaining if executed
  expiresTs: number;                // unexecuted proposals die; no standing orders
}

interface ApprovalToken {
  proposalId: string; approvedTs: number; approver: "owner";
  secondKeyTs: number | null;       // required (≥24h later) only when riskDirection === "increase"
                                    // AND qty × price > TWO_KEY_THRESHOLD; risk-reducing proposals
                                    // (stop/take/kill) are always single-key, immediately executable
  sessionNonce: string;             // minted interactively; no unattended path can forge one
}
```

### 3.4 Ledger

Append-only JSONL, one stream, typed events:
`data.import | screen.run | thesis.saved | plan.approved | plan.revised | plan.delta |
proposal.emitted | proposal.expired | approval.granted | order.filled | monitor.trigger |
policy.changed | kill.executed | calibration.scored | drill.kill | watchlist.updated |
shadow.marked | research.proposed`
— each with actor, capability tier, plan hash where applicable, and pre/post state digests. The
AEL rule stands: **the ledger must be able to reproduce every decision after the fact** (the
`survivalScore` lesson — record the quantity you acted on, not just its inputs).

---

## 3.5 ResearchAgent (S2.5, ND, T1) — added 2026-08-01

Periodic ND pass over the S0 universe, scoped narrower than "find a good investment": **"what does
the mechanical scan structurally miss, and why would it clear S3 if screened."** Output is
`{ symbol, rationale, ts }` filed to the ledger (`research.proposed`) and merged into ScreenEngine's
next input list — nothing more. It has no path to skip S3, tag a name investable, or reach S4
directly; a sourced candidate is, from ScreenEngine's perspective, indistinguishable from any other
universe member. This gives the ND layer a discovery job without opening a second door into judgment
(C1 — the quant gate stays the only entry point).

## 4. ScreenEngine (S3, D)

Config-versioned filter chain, evaluated per market on the PIT panel:

```
liquidity floor → vol exclusion → trend position → mom 12-1 ∩ mom 6-1 → Amihud rank ┐
                                                                                     ├─ intersect → shortlist
E/P > θ₁ → ROE > θ₂ (3y floor) → P/B percentile < θ₃ → vetoes ───────────────────────┘
```

Momentum requires BOTH 12-1 and 6-1 in the top band (two KR-FDR-validated factors agreeing —
robustness without a composite). The Amihud illiquidity rank is likewise KR-FDR-validated
(2026-06-21). Vetoes: negative equity, accruals blowout, asset-growth top decile, leverage floor
(interest coverage / net-debt-EBITDA), heavy net share issuance. **Excluded on evidence:**
52-week-high distance, low-beta, low-ivol failed the KR FDR — reference context only, they gate
nothing. **Validation candidates** (pending FundamentalStore + the symbol-demeaned control arm +
pre-registration): GP/A (Novy-Marx), Piotroski F-score.

- Output: shortlist + per-name factor table. **No composite score exists** (C1). Ranking, where
  needed for capacity, uses a single named factor chosen at registration.
- Vetoes (negative equity, accruals blowout, asset-growth top decile) are absolute — S4 cannot
  override them.
- A screen-config change bumps `screenVersion` and is a `policy.changed` ledger event (T4).
- Implementation reuses: `panel.ts` + `filterPanelCoverage`, `signals.ts` momentum/vol/liquidity
  definitions, `fundamental-metrics.ts` for E/P·ROE·B/P·accruals·assetGrowth.

## 4.5 ExpectationEngine (S3.5, D) — added 2026-08-01

Pure function over the S3 factor table: `(E/P, P/B, wacc) → ImpliedExpectations` (§3.1b), a versioned
reverse-DCF. Runs once per shortlisted name, before DebateDesk opens. No LLM call — this stage is D
specifically so both chairs argue against one fixed number instead of each free-associating their own
"what the market believes," which was the old `pricedInExpectations` string field's weakness.

## 5. PolicyGate + capability enforcement

One module owns every hard bound (position caps, stop monotonicity, order budget, two-key threshold,
freshness minima). Enforcement points:

- **Construction-time:** `OrderProposal` and approved `HorizonPlan` objects can only be built through
  the gate (factory functions; the types are unconstructible elsewhere — the compiler is the first
  permission check).
- **Capability tokens:** stage services receive a tier token at wiring time; ledger writes record the
  tier. An ND service is wired with T1 and *cannot* be handed T2 without a code change (reviewable).
- **T3 is interactive-only:** approval requires a session nonce minted by the owner's interactive
  session. Cron/launchd contexts have no mint path — the "no unattended job may publish" rule, applied
  to capital.
- **T4 is cold-path-only:** limits load from a signed config file at boot; there is no runtime setter.
  Changing a limit = edit file + restart + `policy.changed` event.
- **Fail closed everywhere:** missing config, stale data, or an unknown tier halts the stage with a
  loud monitor event, never defaults open.

## 6. ExecutionAdapter + accounting

- Paper adapter first, on the existing cost ruler (`xsectionCostsFor` per market) so friction is
  charged identically at proposal time and fill time.
- Book accounting reuses the audited patterns: `markEquity`/delta-trading from `book.ts`,
  **chain-linked `navIndex`/`bookIndex`/`benchIndex` from inception** (both-legs-same-window, C4),
  contributions excluded from return.
- The kill switch is `applyTargets([])` through this same path, with a persisted `stoppedAt` — the
  Book-A lesson pair: liquidation must reuse the audited path, and a stop must survive env changes.
- Measurement currency + FX policy (hedged/unhedged) are registration fields; both benchmark legs
  are measured in that one declared currency.
- The **no-debate shadow book** (raw S3 shortlist, equal-weight, default plans) runs through this
  same adapter in mark-only mode — same cost ruler, no orders — so debate-vs-screen attribution is
  computable at validation time (`shadow.marked`).
- Later live adapter (Toss) sits behind the same interface; going live is a T4 policy change plus a
  new registration, not a flag flip.

## 7. MonitorDaemon

Deterministic, T0/T1. Daily: band-trigger scan against every live `HorizonPlan` (emits *draft*
trigger notices), freshness/coverage alarms, drift vs sleeve weights, order-budget consumption.
Scheduled: horizon-anniversary review tasks (3/6/12/24/36mo per position) — opens a review with the
thesis checkpoint attached; an unanswered review past its grace window escalates to a WAIT-only lock
on the name (no adds while a checkpoint is overdue). Weekly digest through the existing digest
surface.

Also owned here: the **earnings-calendar watch** that arms the ADD blackout window, the shadow
no-debate book's daily mark, the **quarterly kill-drill scheduler** (`drill.kill`), watchlist
maintenance for debate-PASS names, the horizon-anniversary **persona calibration scoring job**
(`calibration.scored` — recorded for human persona review, never fed back into sizing), and — added
2026-08-01 — the **Plan Delta reviewer**: a single-fact material-event trigger (an 8-K, a competitor
print) routes to the Orchestrator persona alone, who may reweight a scenario probability or annotate a
checkpoint (`plan.delta`) but can never move a stop/add/take number; only a full S4 re-debate touches
plan numbers.

## 8. Failure modes designed against

| failure | design answer |
|---|---|
| stale data silently priced | freshness fail-closed (S1) + `markStaleSymbols` surfaced |
| impulse trading a crash | proposals only from plans; two-key + 24h for size; order budget |
| stop quietly widened "to give it room" | PolicyGate monotonicity — refused at construction |
| plan rewritten after the fact | plan hash stamped in every order + append-only ledger |
| LLM talks itself into an order | ND capped at T1 by wiring; no mint path for T3 nonces |
| composite score smuggles activity back in | no composite exists; single named factors only |
| debate personas converge (groupthink) | positions filed in isolation before rebuttal; personas fixed by wiring, not prompt mood |
| Orchestrator rubber-stamps the Bull | synthesis refused unless every rejected Bear falsifier is addressed by name; dissent stored verbatim for post-mortems |
| self-reported confidence games sizing | confidence recorded but never used; sizing reads only the D-computed disagreementScore |
| persona invents numbers | every claim tagged [Actual]/[Estimated]/[Assumption]; [Actual] without a source ref is refused at filing (vibe-investing data-integrity rule) |
| debating the business instead of the price | `expectationCritique` is a mandatory field arguing against the D-computed `ImpliedExpectations` number — not the business |
| benchmark drift makes results unfalsifiable | benchmark + anchor fixed at registration, chain-linked |
| liquidation computes equity a second way | kill = `applyTargets([])` through the audited path |
| limits edited in the heat of the moment | T4 cold path: file + restart + ledger event |
| a crash stop waits 24h behind two-key | two-key + order budget bind risk-INCREASING proposals only; stop/take/kill are single-key, budget-exempt, immediate |
| price sits in an undefined band gap | band completeness: `STOP < ADD ≤ WAIT ≤ TAKE` total order; gaps resolve to WAIT |
| stopped name whipsaws straight back in | 6-month re-entry cooldown; re-entry only when BOTH chairs propose |
| earnings gap jumps the stop band | gap policy fixed at entry: fire at next tradable price; ADD blackout around earnings |
| debate cost is certain, value unmeasured | mandatory no-debate shadow arm tracks the raw S3 shortlist for attribution |
| one-factor book masquerades as diversified | per-sector + aggregate factor-tilt caps in PolicyGate (Book A: 38 names, one momentum bet) |
| Bear says PASS but the entry sizes normally | PASS pins disagreementScore to 1.0 ⇒ minimum entry cap |
| each persona invents its own "market belief" | ExpectationEngine (S3.5, D) computes ONE ImpliedExpectations number; both chairs argue against it, not their own guesses |
| a portfolio of "diversified" names is one theme bet | `themeTags` + PolicyGate theme-exposure cap (Book A: 38 names, one narrative) |
| a single news item triggers a full re-debate every time | Plan Delta: Orchestrator-only, non-number-moving review for single-fact updates; only re-debate moves numbers |
| a single news item is ignored until the monthly cycle | falsifier events and Plan Delta both fire outside the monthly cadence — the cycle is a floor, not the only trigger |
| Research sourcing becomes a second door into judgment | sourced candidates re-enter at S3 and face the same screens as any other name — no bypass path exists |
| scenario probabilities silently favor the persona's own case | D-validated: 4 cases must sum to 1.0 and stay price-ordered; construction-time refusal otherwise |

## 9. Build order (when implementation is approved — not now)

1. **FundamentalStore** + PIT joins (extends existing fetchers; enables EPS/ROE/PBR screens)
2. ScreenEngine on the existing panel machinery + screen config v1, **+ ExpectationEngine** (S3.5 is
   pure D and cheap — lands alongside the screen, not with the debate)
3. Schemas + PolicyGate + Ledger (the permission skeleton — before any order code exists; includes
   `themeTags` taxonomy + theme-exposure cap, `ScenarioSet` validation)
4. **DebateDesk + PersonaLibrary** (SKILL.md personas under `skills/personas/`, Bull/Bear/Orchestrator
   protocol, number-tagging enforcement, DebateRecord ledger, disagreementScore → weight-cap rule,
   ScenarioSet authoring, Plan Delta reviewer) **+ ResearchAgent** (same ND/T1 wiring, ships together
   since both are LLM-authored discovery/judgment surfaces reviewed as one unit)
5. Paper ExecutionAdapter + accounting (reusing book.ts + chain-link discipline)
6. OrderProposer + ApprovalDesk (interactive T3 path)
7. MonitorDaemon + digests (incl. horizon-anniversary re-debates, calibration scoring, Plan Delta
   routing, earnings blackout watch)
8. **Registration document** (benchmark, criteria, early stop) → first paper order
9. ≥ 12-month paper validation → live-adapter decision as a separate registration
10. **Deferred, not v1:** Knowledge Graph (entity/supply-chain/competitor/macro link store) — revisit
    only after the core validates (§9 of the workflow doc)

Each phase lands TDD with the full suite green, per house rules.


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
