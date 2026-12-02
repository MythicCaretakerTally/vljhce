// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** Operator console — renders real engine output from data.json. */
import { mountPipeline, STAGES } from "./pipeline3d.js";
import { renderReview } from "./review.js";

const C = {
  d: "#67d4e8",
  nd: "#e878c0",
  human: "#ecc470",
  ink: "#e8e6df",
  dim: "#9aa0b0",
  ok: "#7fd8a4",
  danger: "#e06552",
  line: "rgba(120,130,160,0.25)",
};
const DAY = 24 * 60 * 60 * 1000;
const fmt = (n, d = 1) => Number(n).toFixed(d);
const dateOf = (ts) => new Date(ts).toISOString().slice(0, 10);

async function main() {
  const data = await (await fetch("data.json")).json();

  renderMast(data);
  renderReview(data);
  renderStageRail();
  mountPipeline(document.getElementById("pipeline-canvas"));
  renderOrderSheet(data);
  renderGuide(data);
  renderFanChart(data);
  renderImplied(data);
  renderNews(data);
  renderDebate(data);
  renderGaps();
  renderScreen(data);
  renderLedger(data);
  window.addEventListener("resize", () => renderFanChart(data));
}

function renderMast(data) {
  const regimeChips = (data.regimes ?? []).map((r) => {
    const ko = r.label === "bull" ? "강세" : r.label === "bear" ? "약세" : "중립";
    return `<span class="chip">${r.market.toUpperCase()} 레짐 <b>${ko}</b> (200일선 상회 ${r.breadthAbove200dPct}%)</span>`;
  });
  document.getElementById("mast-chips").innerHTML = [
    `<span class="chip">symbol <b>${data.symbolLabel ?? data.symbol}</b></span>`,
    ...regimeChips,
    data.dataMode ? `<span class="chip">data <b>${data.dataMode}</b></span>` : "",
    `<span class="chip">plan <b>${data.plan.planHash}</b></span>`,
    `<span class="chip">models <b>${data.debate.modelConfigHash}</b></span>`,
    `<span class="chip">personas <b>${data.debate.libraryVersion}</b></span>`,
  ].join("");
}

function renderStageRail() {
  const rail = document.getElementById("stage-rail");
  const detail = document.getElementById("stage-detail");
  rail.innerHTML = STAGES.map(
    (s) =>
      `<div class="stage-cell is-${s.kind}" data-desc="${s.desc}"><b>${s.id}</b> ${s.name}<span class="t">${s.tier}${s.kind === "human" ? " · HUMAN" : s.kind === "nd" ? " · ND" : ""}</span></div>`,
  ).join("");
  rail.querySelectorAll(".stage-cell").forEach((cell) => {
    cell.addEventListener("pointerenter", () => (detail.textContent = cell.dataset.desc));
  });
}

/* ── Order sheet: what to buy, at what price, and where to sell ──────────── */
const BUDGET_EXAMPLE = 10_000_000; // ₩1,000만 기준 예시

function moneyFor(market) {
  return market === "kr" ? (v) => `₩${Math.round(v).toLocaleString()}` : (v) => `$${v.toFixed(2)}`;
}

function renderOrderSheet(data) {
  const table = document.getElementById("order-sheet");
  const meta = document.getElementById("orders-meta");
  const foot = document.getElementById("orders-foot");
  const positions = data.positions ?? [];
  const totalCandidates = data.screen.shortlist.length + data.screen.excluded.length;

  if (positions.length === 0) {
    table.innerHTML = `<tr><td style="padding:1.2rem">이번 달 매수 종목 없음 — <b>현금 보유가 이번 달의 결론</b>입니다. ${totalCandidates}개 후보 전부가 기준 미달이거나 토론에서 반대가 이겼습니다.</td></tr>`;
    meta.textContent = `${totalCandidates} candidates · 0 orders`;
    foot.textContent = "";
    return;
  }

  const totalWeight = positions.reduce((s, p) => s + p.weightPct, 0);
  meta.textContent = `${totalCandidates}개 후보 → ${positions.length}개 매수 · 투자금의 ${fmt(totalWeight, 1)}%만 사용 (나머지는 현금)`;

  const rows = positions
    .map((p) => {
      const m = moneyFor(p.market);
      const slice = Math.round((BUDGET_EXAMPLE * p.weightPct) / 100);
      const addCond =
        p.addPrice !== null
          ? `<span class="m add-c">${m(p.addPrice)}</span><span class="cond">아래 3조건 <b>모두</b> 충족 시에만 같은 금액 1회 추가 (최대 ${p.addTranchesMax ?? 2}회):<br>` +
            `① 가격 ≤ ${m(p.addPrice)} (${p.addPct}%)<br>` +
            `② ${p.checkpoint ?? "등록된 체크포인트 유지"}<br>` +
            `③ 실적발표 전 5거래일 ~ 후 2거래일이 아닐 것</span>`
          : "—";
      const stopCond =
        `<span class="m stop-c">${m(p.stopPrice)}</span><span class="cond">가격 조건: 여기 아래로 가면 <b>전량 매도</b> (${p.stopPct}%) — 이유 불문<br>` +
        (p.exitSignal ? `가격 무관 신호: <b>${p.exitSignal}</b> 발생 시 즉시 매도 검토 (손절선은 조이기만 가능, 늦추기 불가)</span>` : "</span>");
      return `<tr>
        <td class="sym">${p.label}<span class="sub">${p.market.toUpperCase()} · ${p.sector} · plan ${p.planHash}</span></td>
        <td><span class="m buy">${m(p.entryPrice)}</span><span class="cond">지금 시장가 근처. 비중 ${fmt(p.weightPct, 2)}% = 1,000만원당 <b>${slice.toLocaleString()}원</b></span></td>
        <td>${stopCond}</td>
        <td>${addCond}</td>
        <td>${p.takePrice !== null ? `<span class="m take-c">${m(p.takePrice)}</span><span class="cond">도달 시 보유량의 <b>${Math.round(p.takeFraction * 100)}%</b> 매도 (+${p.takePct}%). 목표가 상향은 실적 체크포인트 개선 시에만 허용 (가격 상승만으로는 불가)</span>` : "—"}</td>
      </tr>`;
    })
    .join("");
  table.innerHTML = `
    <thead><tr><th>종목</th><th>① 살 가격 · 얼마나</th><th>② 손절 (전량 매도)</th><th>③ 추매 (조건부)</th><th>④ 익절 (일부 매도)</th></tr></thead>
    <tbody>${rows}</tbody>`;

  foot.innerHTML =
    `나머지 ${totalCandidates - positions.length}개 후보는 <b>사지 않음</b> (사유는 아래 SCREEN S3 표에 종목별로 명시). ` +
    `모든 가격은 매수 전에 확정·기록되며 이후 유리하게 바꿀 수 없습니다. 지금은 가상 자금(페이퍼) 검증 단계 — 실제 주문은 사람 승인 없이는 나가지 않습니다.`;
}

/* ── Beginner guide: what to do + why, generated from the data ───────────── */
const GATE_KO = {
  "mom-12-1": "최근 1년 상승 흐름이 상위권이 아님",
  "mom-6-1-confirm": "최근 6개월 흐름이 1년 흐름을 뒷받침하지 못함",
  "trend-200d": "주가가 200일 평균선 아래 (하락 추세)",
  "vol-exclusion": "가격 출렁임(변동성)이 너무 큼",
  "amihud-rank": "거래 규모 대비 가격 민감도 조건 미달",
  "liquidity-floor": "하루 거래대금이 너무 적어 사고팔기 어려움",
  "ep-min": "가격에 비해 벌어들이는 이익(E/P)이 기준 미달",
  "roe-min": "자기자본수익률(ROE)이 기준 미달",
  "roe-3y-floor": "최근 3년 중 이익이 크게 꺾인 해가 있음",
  "pb-percentile": "장부가치 대비 주가(P/B)가 상대적으로 비쌈",
  "veto-negative-equity": "자본잠식 (탈락 확정 사유)",
  "veto-accruals": "장부이익과 실제 현금흐름의 차이가 과도함",
  "veto-asset-growth": "자산을 지나치게 공격적으로 불리는 중",
  "veto-leverage": "이자 갚을 능력이 기준 미달",
  "veto-net-issuance": "주식을 새로 찍어 기존 주주 지분을 희석 중",
  "no-visible-filing": "재무제표 데이터가 아직 확보되지 않음",
  "insufficient-price-history": "가격 데이터가 충분히 쌓이지 않음",
};

function renderGuide(data) {
  const isKr = data.market === "kr";
  const money = (v) => (isKr ? `₩${Math.round(v).toLocaleString()}` : `$${v.toFixed(2)}`);
  const label = data.symbolLabel ?? data.symbol;
  const entry = data.entry;
  const row = data.plan.horizons.find((r) => r.months === 12) ?? data.plan.horizons[0];
  const stopPrice = entry.price * (1 + row.stopLossPct / 100);
  const addPrice = row.addBelowPct !== null ? entry.price * (1 + row.addBelowPct / 100) : null;
  const takePrice = row.takeProfitPct !== null ? entry.price * (1 + row.takeProfitPct / 100) : null;
  const budgetExample = 10_000_000; // ₩1,000만 기준 예시
  const slice = Math.round((budgetExample * entry.weightPct) / 100);
  const propose = data.debate.decision === "propose";
  const survivors = data.screen.shortlist.length;
  const total = survivors + data.screen.excluded.length;
  const surv = data.screen.shortlist.find((r) => r.symbol === data.symbol);
  const excludedTop = data.screen.excluded.slice(0, 4);
  const dis = data.debate.disagreementScore;

  const actionCard = propose
    ? `
    <article class="guide-card action">
      <h4>① 이번 달 결론 — ${label} 소량 매수 제안</h4>
      <ol>
        <li><b>아주 조금만 산다.</b> 전체 투자금의 <span class="num">${fmt(entry.weightPct, 2)}%</span>만.
            예: 총 1,000만원이면 약 <span class="num">${slice.toLocaleString()}원</span>어치. 나머지는 현금으로 둔다.</li>
        <li><b>손절선을 먼저 정한다.</b> ${money(entry.price)}에 샀다면, <span class="down">${money(stopPrice)}</span>
            (${row.stopLossPct}%) 아래로 내려가면 <u>이유 불문 전량 매도</u>. 이 선은 절대 아래로 늦추지 않는다.</li>
        ${addPrice !== null ? `<li><b>추매(더 사기)는 조건 3개를 전부 만족할 때만.</b> ① 가격이 <span class="down">${money(addPrice)}</span>(${row.addBelowPct}%) 이하 ② <u>${row.thesisCheckpoint}</u> ③ 실적발표 전후(−5~+2거래일)가 아닐 것. 처음 산 만큼만, 최대 ${data.plan.addTranchesMax}번.</li>` : ""}
        <li><b>그 사이 구간은 아무것도 안 한다.</b> 손절선과 목표가 사이의 움직임은 정상 범위 — 매일 사고파는 것이 손실의 주범이다.</li>
        ${takePrice !== null ? `<li><b>수익실현.</b> <span class="up">${money(takePrice)}</span>(+${row.takeProfitPct}%)에 도달하면 보유량의 ${Math.round(row.takeFraction * 100)}%를 판다. 전부 팔지 않는 이유: 맞았을 때의 이익을 남겨두기 위해.</li>` : ""}
        <li><b>3년 규칙.</b> 36개월이 지나도 목표에 못 갔으면 "물려있는 돈"으로 인정하고 정리한다.</li>
      </ol>
      <span class="small">이 계획 전체가 매수 전에 먼저 기록되고(planHash ${data.plan.planHash}), 이후 절대 유리한 쪽으로 고칠 수 없습니다. 지금은 가상 자금(페이퍼) 검증 단계입니다.</span>
    </article>`
    : `
    <article class="guide-card action">
      <h4>① 이번 달 결론 — 사지 않는다 (관망)</h4>
      <p>후보 전부가 기준을 통과하지 못했거나 토론에서 반대가 이겼습니다. <b>현금 보유가 이번 달의 정답</b>입니다 —
      아무것도 안 사는 것도 하나의 결정이며, 이 시스템은 "매달 뭐라도 사야 한다"는 규칙이 없습니다.</p>
    </article>`;

  const whyScreen = `
    <article class="guide-card why">
      <h4>② 왜 이 종목인가 — 1차: 기계적 검증 (스크린)</h4>
      <p>${total}개 후보 중 <b>${survivors}개</b>만 통과했습니다. 사람의 감이 아니라 숫자 기준입니다:</p>
      ${surv ? `<ul>
        <li>최근 1년 흐름(모멘텀) <span class="num">+${fmt(surv.mom12_1 * 100, 0)}%</span> — 상승 추세가 살아있는지</li>
        <li>가격 대비 이익(E/P) <span class="num">${fmt(surv.epsToPrice * 100, 1)}%</span> — 1만원어치 주식이 1년에 약 ${isKr ? `${Math.round(surv.epsToPrice * 10000)}원` : `${fmt(surv.epsToPrice * 100, 1)}%`}을 벌어들임</li>
        <li>자기자본수익률(ROE) <span class="num">${fmt(surv.roe * 100, 0)}%</span> — 회사가 자기 돈을 얼마나 잘 굴리는지</li>
      </ul>` : ""}
      <p>떨어진 종목과 사유 (예시):</p>
      <ul>
        ${excludedTop.map((e) => `<li><span class="num">${e.symbol}</span> — ${GATE_KO[e.gate] ?? e.gate}</li>`).join("")}
      </ul>
      <span class="small">전체 탈락 사유는 오른쪽 SCREEN S3 표에 있습니다. 어떤 AI도 이 관문을 건너뛸 수 없습니다.</span>
    </article>`;

  const whyDebate = `
    <article class="guide-card why">
      <h4>③ 왜 이 가격에 사는가 — 2차: 가격 검증 + 찬반 토론</h4>
      <p><b>지금 가격은 이미 미래를 가정하고 있습니다.</b> ${label}의 현재 가격은 앞으로 연
      <span class="num">${fmt(data.implied.impliedRevenueGrowthPct, 1)}%</span> 성장을 깔고 있다고 계산됩니다.
      토론의 주제는 "좋은 회사냐"가 아니라 <u>"이 가정이 틀렸느냐"</u>입니다 — 좋은 회사도 비싸게 사면 손해이기 때문입니다.</p>
      <p><b>찬성(Bull)과 반대(Bear) AI가 따로 논거를 쓰고 서로 공격</b>한 뒤, 중립 심판이 결정했습니다:</p>
      <p style="border-left:2px solid var(--ok);padding-left:.6rem">${data.debate.rationale}</p>
      <p><b>반대 의견도 지우지 않고 보관합니다</b> (나중에 틀렸을 때 복기하기 위해):</p>
      <p class="small" style="border-left:2px solid var(--nd);padding-left:.6rem;margin-top:0">
        "${data.debate.dissent.claim}" — 이 반대가 맞았다는 신호: ${data.debate.dissent.falsifier}</p>
      <p>의견 차이 점수 <span class="num">${fmt(dis, 2)}</span> → 차이가 클수록 <b>덜 삽니다</b>.
      ${propose ? `이번엔 차이가 ${dis < 0.2 ? "작아 제안 비중이 거의 그대로" : "있어 비중이 자동으로 줄어든 상태"}입니다.` : ""}</p>
    </article>`;

  const glossary = `
    <article class="guide-card glossary">
      <h4>용어 풀이</h4>
      <dl>
        <dt>손절 (STOP)</dt><dd>정해둔 선 아래로 떨어지면 파는 것. 손실을 작게 끊어 큰 사고를 막는 안전벨트.</dd>
        <dt>추매 (ADD)</dt><dd>내렸는데 회사가 멀쩡할 때만, 정해진 횟수만큼 더 사는 것. "물타기"와 달리 조건과 한도가 미리 정해져 있음.</dd>
        <dt>관망 (WAIT)</dt><dd>아무것도 하지 않는 구간. 대부분의 날은 여기에 해당하는 것이 정상.</dd>
        <dt>수익실현 (TAKE)</dt><dd>목표가에서 일부를 파는 것. 욕심의 상한선을 미리 정해두는 장치.</dd>
        <dt>E/P (이익수익률)</dt><dd>주가 대비 1주당 이익. 높을수록 "이익에 비해 싸다". PER의 역수.</dd>
        <dt>ROE</dt><dd>자기자본수익률. 회사가 주주 돈 100원으로 1년에 몇 원을 버는지.</dd>
        <dt>P/B (PBR)</dt><dd>장부상 순자산 대비 주가. 낮을수록 장부가치에 비해 싸게 거래.</dd>
        <dt>모멘텀</dt><dd>최근의 가격 흐름. 여기서는 최근 1년(최근 1개월 제외) 상승률.</dd>
        <dt>비중</dt><dd>전체 투자금에서 이 종목이 차지하는 %. 작게 시작하는 것이 이 시스템의 핵심 규칙.</dd>
        <dt>페이퍼 트레이딩</dt><dd>실제 돈 없이 가상 자금으로 검증하는 것. 이 화면 전체가 현재 페이퍼 단계.</dd>
      </dl>
    </article>`;

  document.getElementById("guide-body").innerHTML = actionCard + whyScreen + whyDebate + glossary;
}

/* ── Fan chart: price history + realistic scenario paths + plan bands ────── */

/** Deterministic PRNG (LCG) + Box-Muller — same picture on every load. */
function makeNormals(seed) {
  let s = seed >>> 0;
  const next = () => ((s = (1664525 * s + 1013904223) >>> 0) / 4294967296);
  return () => {
    const u = Math.max(next(), 1e-9);
    const v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

/**
 * Realistic projection: a Brownian BRIDGE in log space from the entry price to
 * the scenario's 12mo target — the path wanders with the symbol's own realized
 * volatility but ends exactly at the target, so it reads like a price series
 * instead of a smooth curve.
 */
function bridgePath(entryPrice, targetPrice, annVol, steps, seed) {
  const normal = makeNormals(seed);
  const weeklyVol = (annVol / Math.sqrt(52)) * 0.85; // slight damp for legibility
  const logStart = Math.log(entryPrice);
  const logEnd = Math.log(targetPrice);
  const walk = [0];
  for (let i = 1; i <= steps; i++) walk.push(walk[i - 1] + normal() * weeklyVol);
  const path = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const bridgeNoise = walk[i] - t * walk[steps]; // pins the end to the target
    path.push(Math.exp(logStart + (logEnd - logStart) * t + bridgeNoise));
  }
  return path;
}

function renderFanChart(data) {
  const canvas = document.getElementById("fan-chart");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const bars = data.priceBars;
  const entry = data.entry;
  const horizonMs = 365 * DAY; // 12mo projection window
  const t0 = bars[0].ts, t1 = entry.ts + horizonMs;
  const row12 = data.plan.horizons.find((r) => r.months === 12);

  // Realistic projection paths: volatility-consistent Brownian bridges to
  // each scenario's 12mo target (deterministic seeds — same picture per data).
  const annVol = data.realizedVolAnnualized ?? 0.3;
  const STEPS = 52;
  const scenarioOrder = ["bull", "base", "bear", "tail"];
  const paths = data.scenarios.map((s) => ({
    ...s,
    path: bridgePath(entry.price, s.price12moTarget, annVol, STEPS, 7 + scenarioOrder.indexOf(s.case) * 1013),
  }));

  const allPrices = [
    ...bars.map((b) => b.close),
    ...paths.flatMap((p) => p.path),
    entry.price * (1 + row12.stopLossPct / 100),
    entry.price * (1 + (row12.takeProfitPct ?? 0) / 100),
  ];
  const pMin = Math.min(...allPrices) * 0.96, pMax = Math.max(...allPrices) * 1.04;

  const PAD = { l: 54, r: 138, t: 16, b: 26 };
  const X = (ts) => PAD.l + ((ts - t0) / (t1 - t0)) * (w - PAD.l - PAD.r);
  const Y = (p) => PAD.t + (1 - (p - pMin) / (pMax - pMin)) * (h - PAD.t - PAD.b);

  // grid + axes
  ctx.strokeStyle = C.line;
  ctx.fillStyle = C.dim;
  ctx.font = "10px 'IBM Plex Mono', monospace";
  ctx.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const p = pMin + ((pMax - pMin) * g) / 4;
    ctx.beginPath(); ctx.moveTo(PAD.l, Y(p)); ctx.lineTo(w - PAD.r, Y(p)); ctx.stroke();
    ctx.fillText(fmt(p, 0), 8, Y(p) + 3);
  }
  // month ticks: one label every ~3 months, small tick marks monthly
  const MONTH = 30 * DAY;
  const firstMonth = Math.ceil(t0 / MONTH) * MONTH;
  for (let ts = firstMonth, k = 0; ts < t1; ts += MONTH, k++) {
    const x = X(ts);
    ctx.strokeStyle = C.line;
    ctx.beginPath(); ctx.moveTo(x, h - PAD.b); ctx.lineTo(x, h - PAD.b + 4); ctx.stroke();
    if (k % 3 === 0 && w >= 640) ctx.fillText(new Date(ts).toISOString().slice(2, 7), x - 16, h - 8);
  }
  if (w < 640) [t0, t1].forEach((ts, i) => ctx.fillText(dateOf(ts), i === 0 ? 4 : w - 70, h - 8));

  // plan bands from entry forward (governing 12mo row)
  const bandX0 = X(entry.ts), bandX1 = w - PAD.r;
  const band = (loPct, hiPct, color, alpha) => {
    const yHi = Y(entry.price * (1 + hiPct / 100));
    const yLo = Y(entry.price * (1 + loPct / 100));
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    ctx.fillRect(bandX0, yHi, bandX1 - bandX0, yLo - yHi);
    ctx.globalAlpha = 1;
  };
  const floorPct = ((pMin / entry.price) - 1) * 100;
  const ceilPct = ((pMax / entry.price) - 1) * 100;
  band(floorPct, row12.stopLossPct, C.danger, 0.10);                    // STOP zone
  band(row12.stopLossPct, row12.addBelowPct ?? row12.stopLossPct, C.human, 0.08); // ADD zone
  band(row12.takeProfitPct ?? ceilPct, ceilPct, C.ok, 0.08);            // TAKE zone
  ctx.setLineDash([5, 4]);
  for (const [pct, color] of [
    [row12.stopLossPct, C.danger],
    [row12.addBelowPct, C.human],
    [row12.takeProfitPct, C.ok],
  ]) {
    if (pct === null || pct === undefined) continue;
    const y = Y(entry.price * (1 + pct / 100));
    ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(bandX0, y); ctx.lineTo(bandX1, y); ctx.stroke();
    ctx.fillStyle = color; ctx.fillText(`${pct > 0 ? "+" : ""}${fmt(pct, 0)}%`, bandX1 + 4, y + 3);
  }
  ctx.setLineDash([]);

  // price history (with a soft area fill for depth)
  ctx.beginPath();
  bars.forEach((b, i) => (i === 0 ? ctx.moveTo(X(b.ts), Y(b.close)) : ctx.lineTo(X(b.ts), Y(b.close))));
  ctx.lineTo(X(entry.ts), h - PAD.b); ctx.lineTo(X(t0), h - PAD.b); ctx.closePath();
  ctx.fillStyle = C.d; ctx.globalAlpha = 0.06; ctx.fill(); ctx.globalAlpha = 1;
  ctx.strokeStyle = C.d;
  ctx.lineWidth = 2;
  ctx.beginPath();
  bars.forEach((b, i) => (i === 0 ? ctx.moveTo(X(b.ts), Y(b.close)) : ctx.lineTo(X(b.ts), Y(b.close))));
  ctx.stroke();
  ctx.lineWidth = 1;

  // entry marker
  ctx.fillStyle = C.human;
  ctx.beginPath(); ctx.arc(X(entry.ts), Y(entry.price), 4, 0, Math.PI * 2); ctx.fill();
  ctx.fillText(`entry ${fmt(entry.price, 0)} · ${fmt(entry.weightPct, 2)}%`, X(entry.ts) - 60, Y(entry.price) - 10);

  // "today" divider: history left, projection right
  ctx.strokeStyle = C.ink;
  ctx.globalAlpha = 0.35;
  ctx.setLineDash([3, 4]);
  ctx.beginPath(); ctx.moveTo(X(entry.ts), PAD.t); ctx.lineTo(X(entry.ts), h - PAD.b); ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  ctx.fillStyle = C.dim;
  ctx.fillText("실제 ←", X(entry.ts) - 44, PAD.t + 10);
  ctx.fillText("→ 예측 12개월 (변동성 반영)", X(entry.ts) + 6, PAD.t + 10);

  // cone envelope: shaded min/max across the four scenario paths per step
  const stepX = (i) => X(entry.ts + (i / STEPS) * horizonMs);
  ctx.beginPath();
  for (let i = 0; i <= STEPS; i++) {
    const hi = Math.max(...paths.map((p) => p.path[i]));
    i === 0 ? ctx.moveTo(stepX(i), Y(hi)) : ctx.lineTo(stepX(i), Y(hi));
  }
  for (let i = STEPS; i >= 0; i--) {
    ctx.lineTo(stepX(i), Y(Math.min(...paths.map((p) => p.path[i]))));
  }
  ctx.closePath();
  ctx.fillStyle = C.d;
  ctx.globalAlpha = 0.07;
  ctx.fill();
  ctx.globalAlpha = 1;

  // scenario paths: volatility-consistent bridges, width = probability
  const scenarioColor = { bull: C.ok, base: C.d, bear: C.human, tail: C.danger };
  const KO_CASE = { bull: "낙관", base: "기본", bear: "비관", tail: "극단" };
  for (const s of paths) {
    ctx.strokeStyle = scenarioColor[s.case];
    ctx.lineWidth = 1 + s.probability * 3;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    for (let i = 0; i <= STEPS; i++) {
      i === 0 ? ctx.moveTo(stepX(i), Y(s.path[i])) : ctx.lineTo(stepX(i), Y(s.path[i]));
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    // terminal marker + label chip
    const yEnd = Y(s.path[STEPS]);
    ctx.fillStyle = scenarioColor[s.case];
    ctx.beginPath(); ctx.arc(X(t1), yEnd, 3.5, 0, Math.PI * 2); ctx.fill();
    const label = `${KO_CASE[s.case]} ${Math.round(s.probability * 100)}% → ${fmt(s.price12moTarget, 0)}`;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = "rgba(13,15,21,0.85)";
    ctx.fillRect(X(t1) + 6, yEnd - 8, tw + 8, 14);
    ctx.fillStyle = scenarioColor[s.case];
    ctx.fillText(label, X(t1) + 10, yEnd + 3);
  }

  // current price chip on the divider
  ctx.fillStyle = C.human;
  const priceLabel = `현재 ${fmt(entry.price, 0)}`;
  const pw = ctx.measureText(priceLabel).width;
  ctx.fillRect(X(entry.ts) - pw - 14, Y(entry.price) - 8, pw + 10, 14);
  ctx.fillStyle = "#0d0f15";
  ctx.fillText(priceLabel, X(entry.ts) - pw - 9, Y(entry.price) + 3);

  document.getElementById("chart-meta").textContent =
    `${data.symbolLabel ?? data.symbol} · ${bars.length} bars → 12mo cone · bands from planHash ${data.plan.planHash}`;
  document.getElementById("chart-legend").innerHTML = [
    ["실제 가격", C.d], ["예측 경로: 낙관/기본/비관/극단 — 이 종목의 실제 변동성으로 시뮬레이션, 선 굵기 = 확률", C.ok],
    ["손절 구역", C.danger], ["추매 구역", C.human], ["익절 구역", C.ok],
  ].map(([k, c]) => `<span class="key"><i class="swatch" style="background:${c}"></i>${k}</span>`).join("");
}

/* ── Instrument cards ────────────────────────────────────────────────────── */
function renderImplied(data) {
  const im = data.implied;
  const roe0 = im.impliedRoeZeroGrowthPct ?? im.impliedMarginPct;
  const roe0Label = im.impliedRoePlausible === false ? `<span title="제로성장 정상상태로는 수학적으로 불가능한 수준">${fmt(roe0, 0)}%*</span>` : `${fmt(roe0)}%`;
  document.getElementById("implied-dials").innerHTML = [
    ["내재 성장률", `${fmt(im.impliedRevenueGrowthPct)}%`],
    [`ROE@제로성장${im.impliedRoePlausible === false ? " (불능 표기)" : ""}`, roe0Label],
    ["wacc", `${fmt(im.wacc * 100)}%`],
    ["E/P in", fmt(im.inputs.epsToPrice * 100, 1) + "%"],
  ].map(([k, v]) => `<div class="dial"><div class="v">${v}</div><div class="k">${k}</div></div>`).join("");
  const basis = im.growthBasis === "residual-income" ? "잔여이익 모델(실제 ROE 기반)" : im.growthBasis === "gordon-ep" ? "Gordon E/P" : "";
  if (basis) {
    document.querySelector("#card-implied .fine").textContent =
      `현재 가격이 이미 가정하는 것 — 산식: ${basis} (${im.formulaVersion}). 토론은 이 숫자를 공격합니다.`;
  }
}

function renderNews(data) {
  const body = document.getElementById("news-body");
  if (!body) return;
  const n = data.news;
  if (!n || n.itemCount === 0) {
    body.innerHTML = `<p class="kv">최근 30일 수집된 뉴스 없음 — 토론은 공시 데이터만으로 진행됨 (공백도 기록됩니다).</p>`;
    return;
  }
  const sentimentLabel = n.netSentiment > 0.15 ? "긍정 우세" : n.netSentiment < -0.15 ? "부정 우세" : "중립";
  const events = n.events
    .slice(0, 4)
    .map((e) => `<li><span class="tag ${e.status === "rumor" ? "nd" : "d"}">${e.category}·${e.status === "rumor" ? "루머" : "발표"}</span> ${e.title}</li>`)
    .join("");
  const headlines = n.headlines
    .slice(0, 5)
    .map((h) => `<li><span class="num">${new Date(h.ts).toISOString().slice(5, 10)}</span> ${h.title}</li>`)
    .join("");
  const calRows = (data.newsCalibration ?? [])
    .map((c) =>
      c.status === "measured"
        ? `<tr><td>${c.indicator}</td><td class="num">${c.avgExcessFwdPct > 0 ? "+" : ""}${c.avgExcessFwdPct}%p</td><td class="num">${Math.round(c.hitRatePositive * 100)}%</td><td class="num">${c.samples}</td><td class="pass-dot">측정됨</td></tr>`
        : `<tr><td>${c.indicator}</td><td>—</td><td>—</td><td class="num">${c.samples}</td><td style="color:var(--ink-dim)">표본 부족</td></tr>`,
    )
    .join("");
  const calMeta = data.calibrationMeta;
  body.innerHTML = `
    <p class="kv">${data.symbolLabel ?? data.symbol} — 최근 30일 <b>${n.itemCount}건</b> (7일 ${n.count7d}건) ·
      렉시콘 감성 <span class="num">${fmt(n.netSentiment, 2)}</span> (${sentimentLabel}, 휴리스틱 [Estimated])</p>
    ${calRows ? `<p class="kv" style="margin-top:.5rem"><b>발화 지표의 과거 반영율</b> — 이 지표가 떴을 때 이후 ${calMeta?.horizonDays ?? 5}거래일 동안 실제로 어땠나 (${calMeta?.symbolsUsed ?? "?"}개 종목 이력 기준)</p>
      <table class="screen"><thead><tr><th>지표</th><th>평균 초과수익</th><th>적중률</th><th>표본</th><th>상태</th></tr></thead><tbody>${calRows}</tbody></table>
      <p class="fine" style="margin-top:.3rem">"표본 부족"은 효과를 모른다는 뜻입니다 — 아는 척하지 않고, 데이터가 쌓이면 측정됩니다. 측정치도 참고용일 뿐 매수/매도 규칙에는 반영되지 않습니다.</p>` : ""}
    ${events ? `<p class="kv" style="margin-top:.4rem"><b>이벤트 레이더</b> (정성 트랙 — 토론 증거)</p><ul class="kv" style="padding-left:1rem">${events}</ul>` : ""}
    <p class="kv" style="margin-top:.4rem"><b>최근 헤드라인</b></p>
    <ul class="kv" style="padding-left:1rem">${headlines}</ul>`;
}

function renderDebate(data) {
  const d = data.debate;
  document.getElementById("debate-body").innerHTML = `
    <div class="verdict">
      <span class="word ${d.decision}">${d.decision.toUpperCase()}</span>
      <div class="gauge" title="disagreementScore"><i style="width:${Math.round(d.disagreementScore * 100)}%"></i></div>
      <span class="mono" style="font-size:.65rem;color:var(--ink-dim)">${fmt(d.disagreementScore, 2)}</span>
    </div>
    <p class="kv">rationale — <b>${d.rationale}</b></p>
    <p class="kv mono" style="font-size:.6rem">bull ${d.models.bullChair} · bear ${d.models.bearChair} · orch ${d.models.orchestrator}</p>
    <div class="dissent"><b>dissent (${d.dissent.role})</b> — ${d.dissent.claim}; falsifier: ${d.dissent.falsifier}</div>`;
}

function renderScreen(data) {
  const rows = data.screen.shortlist
    .map((r) => `<tr><td class="pass-dot">●</td><td>${r.symbol}</td><td>${fmt(r.mom12_1 * 100, 0)}%</td><td>${fmt(r.epsToPrice * 100, 1)}%</td><td>${fmt(r.roe * 100, 0)}%</td></tr>`)
    .join("");
  const excluded = data.screen.excluded
    .map((e) => `<tr><td class="fail-dot">●</td><td>${e.symbol}</td><td colspan="3">${e.gate}</td></tr>`)
    .join("");
  document.getElementById("screen-body").innerHTML = `
    <table class="screen">
      <thead><tr><th></th><th>symbol</th><th>mom12-1</th><th>E/P</th><th>ROE</th></tr></thead>
      <tbody>${rows}${excluded}</tbody>
    </table>`;
}

/** Honest gaps vs an analyst-grade process — shown, not hidden. Static list, updated per release. */
const ANALYST_GAPS = [
  { tag: "해소", text: "밸류에이션 v2 (ri-v2): 잔여이익 모델로 gordon-v1의 저P/B 붕괴 해결 — 불능 값은 표기로 노출" },
  { tag: "해소", text: "매출·순마진·매출성장률 수집 (DART/EDGAR 계정 추가) — 아직 스크린 게이트는 아님(FDR 검증 전)" },
  { tag: "해소", text: "공시 목록 수집 (DART list + EDGAR 8-K/10-Q 제목·일자) — 이벤트 레이더가 [Actual]로 인용" },
  { tag: "해소", text: "시장 레짐 (자체 스토어 200일선 상회 비율·중위 모멘텀) — 마스트헤드·토론 컨텍스트" },
  { tag: "해소", text: "뉴스 반영율 표본: 수집을 전 216종목으로 확대 — 인제스트마다 자동 축적" },
  { tag: "부분", text: "분기 재무: EDGAR 10-Q·DART 분반기 경로 확인 완료 — 분기 체크포인트 검증 잡과 함께 배선 예정" },
  { tag: "데이터", text: "컨센서스 추정치: 무료 신뢰 소스 부재(Yahoo API 폐쇄) — 유료(FMP 등) 결정 필요" },
  { tag: "데이터", text: "공시 원문 전문·세그먼트: XBRL 세그먼트 축 파싱 필요 — 보류" },
  { tag: "운영", text: "실제 LLM 토론은 --live + ANTHROPIC_API_KEY 필요 (기본은 스크립트 스텁)" },
  { tag: "운영", text: "실시간 호가(Toss) 어댑터 미구현 — 라이브 전환 시점에 이식" },
  { tag: "운영", text: "워크플로우 전체 백테스트 + 등록 문서 미완 — 첫 페이퍼 주문 전 필수" },
];

function renderGaps() {
  const body = document.getElementById("gaps-body");
  if (!body) return;
  body.innerHTML = `
    <p class="kv" style="margin-bottom:.5rem">이 시스템이 <b>아직 못 하는 것</b>을 숨기지 않습니다 — 아는 것보다 모르는 것을 정확히 아는 게 이 설계의 규율입니다.</p>
    <ul class="kv" style="padding-left:0;list-style:none">
      ${ANALYST_GAPS.map((g) => `<li style="margin-bottom:.35rem"><span class="tag ${g.tag === "해소" ? "d" : g.tag === "부분" ? "nd" : "mono-tag"}" ${g.tag === "해소" ? 'style="color:var(--ok);border-color:var(--ok)"' : ""}>${g.tag}</span> ${g.text}</li>`).join("")}
    </ul>`;
}

function renderLedger(data) {
  document.getElementById("ledger-tape").innerHTML = data.ledger
    .map((e) => `<li><span class="seq">${String(e.seq).padStart(2, "0")}</span><span class="tier ${e.tier}">${e.tier}</span><span>${e.type}</span><span style="margin-left:auto">${e.actor}</span></li>`)
    .join("");
}

main().catch((err) => {
  document.body.insertAdjacentHTML("beforeend", `<pre style="color:#e06552;padding:2rem">${err}</pre>`);
});
