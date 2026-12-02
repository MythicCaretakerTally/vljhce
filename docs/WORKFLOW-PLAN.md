# Investment Workflow — full pipeline plan

**Date:** 2026-07-31 · local-only (gitignored) · status: **DESIGN ONLY — nothing here is implemented**
Companion: [INVEST-ENGINE-DESIGN-2026-07-31.md](INVEST-ENGINE-DESIGN-2026-07-31.md) (component/engine design)

---

## 1. Purpose and scope

A **mid-to-low frequency** investment workflow: decisions on weeks-to-months cadence, positions managed
against **3 / 6 / 12 / 24 / 36-month horizon plans**, with strict authority management at every stage.

This replaces nothing in AEL. AEL keeps running as-is (standing decision 2026-07-31); this workflow is a
separate design that **reuses AEL's data plane and its paid-for lessons**, and will be validated as a
paper book first.

Out of scope, permanently: high-frequency trading, intraday signals as decision drivers, evolutionary
strategy search, any non-deterministic component placing orders.

---

## 2. Design constraints — the lessons this lab already paid for

Every constraint below is backed by a measurement made in this repo, not by taste.

| # | Constraint | Evidence |
|---|---|---|
| C1 | **Activity is a cost, never a signal.** No score, screen, or rule may reward trade count. | Survival score ~98% rank-correlated with trade count bred losers; null experiment: on a losing book, ranking keys only differ while EV < 0 (`2bd245c`) |
| C2 | **Fees are a first-order term.** Every proposal carries its expected friction; the order budget is a hard cap. | Fees = 46% of July losses; ₩1.05M burned in 33h of redundant rotations |
| C3 | **Every deployment is pre-registered**: prediction, benchmark, decision rule, early stop — written before the first order. | KR Book A: the −8% early stop fired and capped the loss at −11.9% during a −12.8% market crash |
| C4 | **Benchmark is chosen at registration**, both legs measured on the same window, chain-linked. | The excess-vs-what question flipped conclusions (EW −26.6% vs BTC +110%); benchIndex bug reported +10% for a book that trailed by 10 points |
| C5 | **Point-in-time everything.** No fundamental figure is used before its filing was public; no today-universe applied to yesterday. | Ragged panel manufactured FDR discoveries; today's-top-500 universe pre-filtered for survival AND growth |
| C6 | **Data coverage must be monotone and fresh-bounded.** | The meta-trader silently truncated the research panel on every reboot; frozen data + loose stats produced confident wrong verdicts pointing in OPPOSITE directions |
| C7 | **Decisions need evidence proportional to their cadence.** Mid-low frequency = few, large decisions on long windows — the regime where inference is actually possible. | MinTRL: separating Sharpe 2 from 1 needs ~2.7 years of daily data; a 24h window is powerless. 88.6% of AEL culls were decided on ≤3 trades |
| C8 | **Non-determinism never touches the order path.** | AEL non-negotiable #1 (no LLM in the trade loop), kept |
| C9 | **Secrets never enter git; no unattended job publishes.** | The 2026-07-25 credential leak; hooks in `scripts/githooks/` |

---

## 3. The pipeline

Base flow — **data collection & handling → analysis & judgment → order** — decomposed into 9 stages.
Each stage is classified **D (deterministic)** or **ND (non-deterministic)**, and the boundary
between them is a permission boundary (§6): ND output can *inform* but can never *execute*.

```
S0   Universe          [D]  who is investable at all
S1   Ingest            [D]  pull + merge + validate data          ─┐
S2   Handle            [D]  PIT alignment, freshness, corp actions ─┤ data collection & handling
S2.5 Research sourcing [ND] proposes candidates beyond the rule scan ┘ (still must clear S3)
S3   Quant screens     [D]  technical + fundamental filters       ─┐
S3.5 Expectation Engine[D]  what the current price already implies │
S4   Qualitative       [ND] thesis per surviving candidate         ─┤ analysis & judgment
S5   Horizon plan      [ND→D] targets per 3/6/12/24/36mo, bounded  ─┘
S6   Order proposal    [D]  sized orders + friction estimate      ─┐
S7   Approval          [HUMAN] the only gate that releases capital ─┤ order
S8   Execute+Monitor   [D]  fills, ledger, drift/trigger watch    ─┘
```

### S0 — Universe (D)
Investable set defined by rule, reviewed quarterly: listing venue, minimum trailing dollar-volume
(point-in-time, the `eligibleAsOf` discipline), no leverage/derivative products. KR + US equities +
optionally BTC/ETH as a separate sleeve. The universe file is versioned; every decision records which
universe version it saw.

### S1 — Ingest (D)
Same sources AEL uses today (§data plane in the engine doc): Binance (coin), Yahoo (KR/US daily),
Toss (live KR/US quotes), DART (KR fundamentals), EDGAR (US fundamentals), KRX (breadth), BOK ECOS
(macro). Coverage-monotone merges (`importSeries` post-`7b160fd` semantics), freshness ceilings, gap
counting. **A stale or thin input degrades the stage to "no new decisions", never to "decide on old
data silently".**

### S2 — Handle (D)
- Point-in-time joins: a fundamental row becomes visible at `fiscalAvailabilityMs`, not at fiscal date.
- Corporate-action normalization (splits/dividends) before any return computation.
- Panel coverage guard before any cross-sectional statement.

### S2.5 — Research sourcing (ND, T1)
A bounded hypothesis-generation layer, added in response to external review (2026-08-01): the S0
universe scan is mechanical (listing + liquidity), which means the workflow only ever evaluates what
a rule already noticed. Research sourcing runs a periodic ND pass over the universe asking a narrower
question than "what's a good investment" — **"what candidate does the mechanical scan structurally
miss, and why would it clear S3 if screened"** (e.g. an overlooked sub-sector, a spinoff not yet in
the momentum window, a name whose factor values just crossed a threshold). Every output is a symbol +
a one-paragraph rationale, filed to the ledger (`research.proposed`) — **nothing else**. It cannot
tag a name as investable, skip S3, or feed S4 directly: a sourced candidate re-enters exactly at S3
and must pass the same screens as anything else. This keeps the quant gate as the only entry point
into judgment (C1) while giving the ND layer a discovery job instead of only an evaluation job.

### S3 — Quantitative screens (D)
Two families, both **filters** (in/out + rank), never a blended composite (C1 — composites are where
the activity leak hid last time):

**Technical (trend/quality of trade):**
- 12-1 momentum rank (documented factor; used as a *screen*, not a book)
- **mom-6-1 confirmation** — a name passes momentum only when BOTH 12-1 and 6-1 rank in the top band.
  Two validated factors agreeing = robustness without a composite (C1). mom-6-1 passed this repo's
  KR FDR (foundry Sharpe 3.74, 2026-06-21)
- 200-day trend position (above/below)
- **Amihud illiquidity rank** — FDR-validated on this repo's KR panel (2026-06-21); the US live book
  (mom-illiq) is the more robust of the two running experiments
- Volatility band — exclude the top decile of realized vol (lottery exclusion)
- Liquidity floor — trailing dollar volume (execution feasibility; distinct from the Amihud *premium* rank)

*Excluded on evidence:* 52-week-high distance, low-beta, and low-ivol all FAILED this repo's KR FDR
(2026-06-21). They may appear as reference context in a debate record but gate nothing.

**Fundamental (quality/value — the user-specified EPS·ROE·PBR axis):**
- **E/P (earnings yield, EPS-based)** > threshold — profitable, not merely cheap-on-book
- **ROE** > threshold with a 3-year floor (quality that persisted)
- **P/B (PBR)** below a percentile rank within market+sector — cheapness measured relatively, not absolutely
- Red-flag vetoes: negative equity, accruals blowout (Sloan), asset-growth top decile
  (Cooper-Gulen-Schill), **leverage floor** (interest coverage below θ₄ or net-debt/EBITDA above θ₅ —
  negative equity alone catches the disease too late), **heavy net share issuance** (dilution;
  D-computable from filings, and the natural partner of the Bear chair's balance-sheet frame)
- **Validation candidates once FundamentalStore lands** (NOT in the screen until they pass the
  harness): gross profitability GP/A (Novy-Marx — harder to manage than ROE, its natural complement)
  and Piotroski F-score (all 9 components D-computable from DART/EDGAR; both were 401-data-gated on
  2026-06-21). **Precondition for ANY new factor:** the xsection harness first gains its
  symbol-demeaned control arm (the known gap from the coin verdict, 2026-07-28), and each factor test
  is pre-registered like everything else.

All thresholds live in a versioned config; changing one is a **registered event** (it changes the
experiment). The screen's output is a shortlist with per-name factor values — no aggregate score.

### S3.5 — Expectation Engine (D)
Added in response to external review (2026-08-01): `pricedInExpectations` previously lived only as a
persona-authored prose field in S4 — asking an LLM to informally estimate what a price implies is the
weakest version of that idea. This stage **D-computes** it before any debate starts: from E/P and P/B
(already in the S3 factor table) plus a declared cost-of-capital assumption, a reverse-DCF derives the
implied revenue-growth and margin path the CURRENT price requires to be fair. The output —
`ImpliedExpectations` (engine doc §3.5) — is handed to S4 as a fixed, numeric object; Bull and Bear do
not restate it, they **argue against a specific number**. This turns "what does the market believe"
from a narrative-shaped ND guess into a falsifiable D-computed anchor, without adding a new
freestanding ND authority layer (the Narrative Engine question, decided in §9).

### S4 — Qualitative analysis: multi-agent discussion (ND)
For each shortlisted name, a structured **adversarial debate** replaces a single-author thesis. Three
personas, each receiving the SAME S3 factor table and price/fundamental history, argue independently
and each files a complete position — thesis **plus its own draft horizon plan** (stop/add/wait/take
per 3/6/12/24/36mo):

| agent | disposition | job |
|---|---|---|
| **Bull** | bullish | the strongest honest case FOR — why the market underprices it, what the upside path is |
| **Bear** | bearish | the strongest honest case AGAINST — failure modes, base rates, what kills the thesis |
| **Orchestrator** | neutral | runs the protocol, synthesizes, and makes the **final ND-layer decision** |

**Personas, not prompts** (adopted from [monarchjuno/vibe-investing](https://github.com/monarchjuno/vibe-investing)):
each role argues *through* named investor personas defined as versioned SKILL.md-format files — a fixed
**Required Analysis Sequence**, explicit **Decision Rules** ("lean bullish when… / lean bearish when… /
stay neutral when…"), **Risk & Uncertainty Rules**, and **Anti-Hallucination Rules** per persona. Example
default panel:

| role | persona library (v1 picks) | why |
|---|---|---|
| Bull chair | Peter Lynch (GARP), Phil Fisher (quality growth) | frameworks that find what can compound |
| Bear chair | Michael Burry (hard-number contrarian, balance-sheet stress), Nassim Taleb (tail risk) | frameworks that find what breaks |
| Orchestrator | Charlie Munger (multidisciplinary inversion) + Aswath Damodaran (narrative→number valuation) | judgment + a valuation anchor |

A persona is NOT hardwired to a verdict: its framework contains its own bull/bear/neutral conditions, so
a Bull-chair persona can — and must — concede when its own decision rules say bearish. The chair's
disposition governs *which case it is responsible for building*, not which conclusion it is allowed to
reach. Persona files are versioned; every debate records `personaVersion`, so a prompt edit is a
registered change (same discipline as a screen-threshold change).

**Pre-debate checklist (both chairs, mandatory before filing):**
1. **Number integrity** — every quantitative claim tagged `[Actual]` (source: FundamentalStore/filing,
   cited) / `[Estimated]` / `[Assumption]`. An untagged number invalidates the filing; `[Actual]`
   without a source is refused by the runner.
2. **Attack the ImpliedExpectations number** (S3.5, Damodaran/reverse-DCF discipline): the D-computed
   growth/margin path is handed in, not derived by the persona — the debate is about whether that
   specific number is wrong, not about admiring the business.
3. **Event radar** — search for pending M&A, regulatory action, activism, major ownership changes;
   distinguish rumor / announcement / active review. Only cited items enter the record.

**Evidence corpus (defined, PIT-disciplined):** a debate reads (a) the S3 factor table, (b)
store-resident price and fundamental history, (c) filing TEXT — DART originals (KR) and EDGAR
8-K/10-K/10-Q (US), each visible only from its public timestamp, and (d) dated news items. Text obeys
the same PIT rule numbers do (C5): an undated or future-dated source is inadmissible — otherwise the
debate launders lookahead into the record through prose.

**Protocol (fixed, per candidate, per monthly cycle):**
1. **Independent round** — Bull and Bear write positions in isolation (no shared context before
   filing; anti-groupthink is structural, not exhorted).
2. **Rebuttal round** — each attacks the other's specific numbers: entry level, stop distance, add
   logic, take targets, and the falsifier.
3. **Synthesis** — the neutral Orchestrator issues the decision: PASS (no position), or a single
   **draft HorizonPlan** with a written rationale that must explicitly address every Bear falsifier it
   rejected. Unaddressed objections block the synthesis — silence is not a rebuttal.
4. **Dissent is preserved** — the losing position is stored verbatim in the ledger (minority report),
   so every post-mortem can check whether the Bear was right.

**Disagreement is a measurement, not noise.** The spread between the Bull and Bear draft plans
(entry-worthiness, stop distance, take targets) is computed deterministically as a
`disagreementScore`, and the D layer maps it to the position's **initial weight cap**: wide
disagreement ⇒ smaller entry, rule-based (§engine doc). If one chair files PASS (no entry) while the
other proposes, the score is **pinned to 1.0** — a contested entry always enters at the minimum cap;
distance is only computed when two draft plans exist. The debate thereby sizes the position without
ever holding order authority.

**Authority, unchanged (C8):** the whole debate — Bull, Bear, and the Orchestrator's final decision —
is **T1**. "Final" means final within the ND layer: the synthesized draft plan still faces PolicyGate
bounds (S5) and human approval (S7) before any capital moves. No persona can override an S3 red-flag
veto, and a name without a completed debate record cannot advance.

**Re-debate triggers:** every horizon anniversary (3/6/12/24/36mo review re-runs the panel against
realized data), any thesis-falsifier event, and any STOP band hit (the exit debate asks only "does
the registered stop stand?" — it may tighten, never loosen).

**Persona calibration ledger:** at every horizon anniversary the D layer scores each chair's ORIGINAL
draft plan against the realized path (stop hit? checkpoint true? take reached?) and appends a
per-persona calibration record (`calibration.scored`). The record is read by a human at persona-review
time and NEVER feeds sizing or synthesis automatically — self-improving weights are the
confidence-gaming door (C1-adjacent).

**Watchlist:** a name that passes S3 but receives a debate PASS is watchlisted: next cycle it
re-enters debate cheaply with its prior record attached instead of being rediscovered from scratch.

**Scenario tree (added 2026-08-01):** each chair's position states not one path but four —
Bull / Base / Bear / Tail — each with a 12mo price-path sketch and a probability; probabilities are
ND-authored but D-validated (must sum to 1, must be internally price-ordered). This is what lets the
calibration ledger score something sharper than "was the stop hit": at every anniversary the realized
path is matched against the nearest scenario case, so a persona's calibration record shows not just
right/wrong but *which case it systematically over- or under-weights*.

**Portfolio thesis / theme exposure (added 2026-08-01):** every synthesized plan carries a
`themeTags` field (versioned taxonomy, e.g. "AI infra", "consumer AI", "defense", "energy" — same
governance as PersonaLibrary and screen thresholds: a taxonomy edit is a registered event). Thirty
names sharing one theme is one bet, not diversification (Book A: 38 names, one momentum factor, one
crash). PolicyGate enforces a theme-exposure cap alongside the per-name/sector/factor-tilt caps (§6).

### S5 — Horizon plan (ND proposes → D validates)
The core object of this workflow. For every position, **written before entry**, one plan per horizon:

| horizon | question the plan answers |
|---|---|
| 3mo | what price/event means the entry was wrong (STOP)? what dip is an add (ADD)? |
| 6mo | same, plus the first thesis checkpoint |
| 12mo | expected range; partial take-profit (TAKE) level |
| 24mo | thesis milestone — what must be TRUE in the business by now |
| 36mo | full take-profit / terminal review — exit even if nothing happened (dead-money rule) |

Each horizon row defines four **action bands** on (price, thesis-state):
`STOP · ADD · WAIT · TAKE` — with the D-layer enforcing hard bounds:
stop distance may not widen after entry; adds are capped at N tranches and a max position weight;
TAKE levels may move only upward with realized fundamentals, never on price alone. The plan is
**pre-registration at the position level** (C3): the ND layer chooses numbers, the D layer refuses
numbers outside policy, and the whole plan is hash-stamped into the ledger at entry.

Additional D-layer plan rules:
- **Band completeness:** the four bands must totally order the price axis with no gaps or overlaps
  (`STOP < ADD ≤ WAIT ≤ TAKE`); any interval not claimed by another band is WAIT by construction — a
  price can never sit in an undefined state.
- **Gap policy, written at entry:** if price gaps THROUGH the stop band (earnings, halt), the stop
  proposal fires at the next tradable price — a gap never converts a stop into a re-debate. ADD
  proposals are blacked out in the [−5, +2] trading-day window around a scheduled earnings release.
- **Re-entry cooldown:** after a STOP executes, the name is barred from re-entry for 6 months unless
  a fresh debate clears a stricter bar (BOTH chairs proposing entry). A stopped momentum name
  whipsawing straight back in is the crash-rebound trap (Book A2 registration caveat).

**Plan Delta (added 2026-08-01):** a full S4 re-debate is the right response to a thesis-falsifier or
horizon anniversary, but not to every single-fact update (one 8-K, one competitor earnings print) —
that would trade C7's evidence-proportional-to-cadence discipline for reflexive daily churn, the
opposite of what mid-low frequency buys. **Plan Delta** is a lighter ND→D revision type: the
Orchestrator persona alone (no fresh Bull/Bear round) reviews ONE new fact against the live plan's
thesisCheckpoints and scenario tree, and either no-ops or emits a bounded delta (a scenario
probability reweight, a checkpoint note) — it can NEVER move a stop, add level, or take price; only a
full re-debate can touch numbers. Every delta is ledger-recorded (`plan.delta`) with the triggering
fact cited.

### S6 — Order proposal (D)
Generated only from (approved plan × current state): entries for approved theses, band-triggered
adds/stops/takes, and band rebalancing for the sleeve weights. Every proposal carries: expected
friction (C2), the plan hash it derives from, and the trigger that produced it. Proposals expire
unexecuted after a validity window — no standing orders drifting from their context.

### S7 — Approval (HUMAN)
The only stage that releases capital. See §6 permission model.

### S8 — Execute + Monitor (D)
Paper adapter first; fills at the same cost ruler used at proposal time. Append-only ledger. Monitors:
band-trigger watch (daily), drift vs plan, freshness alarms, and the horizon-review scheduler that
opens a review task at each 3/6/12/24/36-month anniversary. **Monitoring is deterministic and may
propose; it may never execute.**

---

## 4. Frequency discipline

- Decision cycle: **monthly** (screens + new theses + plan reviews). Band triggers are checked daily
  but produce *proposals*, not orders.
- **Order budget:** hard monthly cap on turnover (e.g. ≤ 10% of book value/month, tunable at
  registration). The budget is a C2 enforcement, not a guideline — the D layer refuses proposals that
  would exceed it, forcing prioritization. **The budget binds risk-INCREASING turnover only**
  (entries, adds, rebalances): a stop, take, or kill is never refused for budget reasons — a budget
  that blocks an exit is a stop-widening bug wearing a cost-control costume.
- No intraday decision uses intraday data as a *reason*; live quotes exist for execution and marking
  only.

---

## 5. Deterministic / non-deterministic decision map

| decision | class | who may make it | bound by |
|---|---|---|---|
| what data is valid | D | pipeline | freshness/coverage rules |
| who is investable | D | universe rules | quarterly review (human) |
| what candidates get sourced for screening | ND | Research sourcing (S2.5) | must still clear S3; cannot skip the gate |
| who passes screens | D | screen config | versioned thresholds |
| what the current price implies | D | Expectation Engine (S3.5) | reverse-DCF formula, versioned |
| whether a thesis is credible | ND | Bull/Bear debate → neutral Orchestrator | protocol §S4: every rejected falsifier addressed in writing; cannot override vetoes |
| horizon targets (stop/add/wait/take) | ND → D | Orchestrator synthesizes; human owns the save | policy bounds (stop-widening ban, add caps, weight caps) |
| initial position size | D | disagreementScore → weight-cap rule | wider Bull/Bear spread ⇒ smaller entry |
| order size/timing | D | proposer | order budget, position caps |
| **capital release** | **HUMAN** | owner only | approval token; two-key above size limit (risk-increasing only — stops/takes/kill are single-key) |
| execution | D | adapter | approved proposals only |
| plan changes mid-flight | ND → D | human | same policy bounds + a logged reason; stop-loss NEVER loosens |

---

## 6. Permission model (strict by construction)

Five tiers. Each tier is a *capability*, enforced in code at the stage boundary (engine doc §5), not a
convention.

| tier | capability | holder |
|---|---|---|
| T0 | read data / run analysis | everything |
| T1 | write screens, theses, DRAFT plans | analysis stages |
| T2 | emit order **proposals** | proposal engine only |
| T3 | **approve** a proposal → executable | **human owner only** (interactive; no API path without a session token) |
| T4 | change policy bounds / risk limits / universe rules | human owner, **two-step**: signed change file + restart. Never hot-changeable |

Hard rules layered on top:
1. **No ND component holds ≥ T2.** LLM/qualitative output is T1 forever.
2. **Two-key for size — risk-increasing only:** any single RISK-INCREASING proposal (entry, add)
   > X% of book value needs approval twice, ≥ 24h apart (deliberate friction against impulse).
   **Risk-REDUCING proposals (stop, take, kill) are always single-approval and immediately
   executable** — a 24h delay on a large stop during a crash would re-create Book A's three-session
   −12.8% exposure with the delay written into policy.
3. **Kill switch (T3):** one command flattens to cash through the ordinary accounting path — the
   `applyTargets([])` lesson: liquidation must reuse the audited rebalance path, and the stop is
   persisted in book state so no env flag can resurrect it.
4. **Unattended jobs are T0.** They may fetch, mark, alert, and draft — never propose beyond T1,
   never approve, never publish (C9).
5. **Append-only audit:** every T2+ event (proposal, approval, execution, policy change, kill) lands
   in the ledger with actor, trigger, plan hash, and pre/post state. The ledger is the arbiter in any
   dispute with memory.
6. **Limits fail closed.** A missing/stale limit config halts proposals rather than defaulting open —
   the promotion-gate fail-open lesson.
7. **Concentration limits:** per-name cap AND per-sector cap AND an aggregate factor-tilt cap AND a
   **theme-exposure cap** (`themeTags`, §S4) — 38 names is not diversification when they share one
   factor or one narrative bucket. Book A died as ONE momentum bet in three sessions.

---

## 7. Validation plan (paper first — per the 2026-07-31 decision)

- **Paper book** with the same cost ruler AEL's books use; capital notional, fixed at registration.
- **Benchmark, fixed now:** the strategic sleeve weights held as pure buy-and-hold with no screens, no
  plans, no rebalancing beyond drift bands — i.e. the workflow must beat *doing nothing with the same
  allocation*, after costs. Both legs chain-linked from the same anchor (C4).
- **Pre-registered criteria** (to finalize in the registration doc when implementation starts):
  evaluation ≥ 12 months (C7 — monthly-cadence decisions need year-scale windows); the workflow
  VALIDATES on net excess ≥ 0 with turnover inside budget and zero permission violations; early-stop
  on cumulative excess ≤ −X% or any T3 bypass (a permission violation refutes the *system*, whatever
  the P&L says).
- **No-debate shadow arm (mandatory):** the raw S3 shortlist, held equal-weight with default plans,
  is tracked as a shadow book alongside the real one (mark-only, same cost ruler, no orders). After
  12 months the workflow's excess decomposes into screen-vs-benchmark and debate-vs-screen. Without
  this arm the debate's cost is certain and its contribution unmeasurable — the exact
  believed-without-a-null pattern this lab already paid for.
- **Measurement currency declared at registration:** the book is measured in ONE currency (KRW or
  USD) with the FX policy (hedged/unhedged) written down; both benchmark legs measured in that same
  currency (the 1300-vs-1462 lesson).
- **Kill drill:** once per quarter the kill switch is fired on the paper book (or a sandbox copy)
  and ledger-recorded (`drill.kill`) — an untested kill path is a hope, not a control.
- **Cash is the default state:** when screens pass few names, holding cash is the designed outcome,
  not a failure to invest. No minimum-deployment rule exists.
- The pre-registration file is written before the first paper order, same as the AEL books.

---

## 8. What success looks like

Not alpha. The lab already measured where alpha isn't. Success is: **a system where every won is
released by a human decision inside pre-committed bounds, every decision is reconstructible from the
ledger, friction is capped by construction, and the plan for every position — including how it dies —
existed before the position did.** If it also beats its own do-nothing benchmark after costs, that is
the bonus, not the bar.

---

## 9. Scope decisions on external review (2026-08-01)

An external AI review of this design (fed a summary, not the live document — three of its "missing"
items were already present: the persona calibration ledger, the confidence-recorded-never-used rule,
and the no-debate shadow arm) proposed 10 gaps and 7 modules. Four were adopted above — Research
sourcing (S2.5), Expectation Engine (S3.5), Scenario Tree (§S4), Portfolio Thesis / theme exposure
(§S4, §6). The rest, and why:

| proposal | decision | reasoning |
|---|---|---|
| **Narrative Engine** (freestanding Bull/Bear/Consensus/Emerging narrative tracker) | **Rejected as a separate authority** | ImpliedExpectations (S3.5, D-computed) + Event Radar (S4) already answer "what does the market believe" in a falsifiable form. A parallel ND narrative layer with no ground truth re-opens exactly the C1 failure mode — an unfalsifiable signal quietly earning influence |
| **Market Persona debate** (hedge fund / retail / macro-consensus seats arguing alongside Bull/Bear) | **Rejected** | Would re-derive, via more LLM roleplay, what ImpliedExpectations already computes deterministically from price. More seats = more hallucination surface, no more ground truth |
| **Continuous (daily) reasoning** — a plan revised on every news item | **Rejected as literal; adopted as Plan Delta** | Full C7 violation if literal (mid-low frequency was chosen because daily/24h evidence windows are powerless — MinTRL ≈ 2.7yr for Sharpe discrimination). **Plan Delta** (§S5) gives event-driven, non-number-moving updates between full re-debates, which is the real thing being asked for |
| **Knowledge Graph** (entity/supply-chain/competitor/macro link store for 2nd/3rd-order inference) | **Deferred to a Phase-2 backlog item, not v1** | Large standalone infrastructure investment; unjustifiable before the FundamentalStore + ScreenEngine + DebateDesk core clears its own 12-month paper validation (§7) |
| Memory / Agent Calibration | **Already present** — extend, don't rebuild | `calibration.scored` (S4) already scores each persona's original draft against realized outcomes, human-read-only |
| Counterfactual Engine | **Already present** — the no-debate shadow arm (§7) is the load-bearing counterfactual (debate-vs-screen attribution). A momentum-only or do-nothing third arm is a future extension, not a v1 gap |
| Confidence Calibration | **Already the design** — confidence recorded-never-used for sizing; calibration ledger is the correct place it DOES get used (human review, not auto-reweighting) |


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
