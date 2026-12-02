function statusTag(decision) {
  const variant = decision === "recommend" ? "ok-tag" : "danger-tag";
  return `<span class="tag ${variant}">${decision}</span>`;
}

function percent(value) {
  return value === null ? "—" : `${Number(value).toFixed(2)}%`;
}

export function renderReview(data) {
  const review = data.review;
  if (!review || review.artifactType !== "portfolio-review-pack") {
    throw new Error("data.json is missing a portfolio review pack");
  }
  const reasons = review.noDecisionReasons.length === 0
    ? ""
    : `<div class="review-refusal"><b>no-decision</b><span>${review.noDecisionReasons.join(" · ")}</span></div>`;
  const holdings = review.holdings.length === 0
    ? `<p class="review-empty">No holdings in the registered paper book.</p>`
    : `<div class="review-table-wrap" role="region" aria-label="Current holdings" tabindex="0"><table class="review-table">
        <thead><tr><th>Holding</th><th>Evidence date</th><th>Price</th><th>Market value</th><th>Weight</th><th>Freshness</th><th>Decision</th></tr></thead>
        <tbody>${review.holdings.map((holding) => `<tr>
          <td class="mono">${holding.market.toUpperCase()}:${holding.symbol}</td>
          <td class="mono">${holding.priceDate ?? "—"}</td>
          <td class="mono">${holding.price === null ? "—" : holding.price.toLocaleString()}</td>
          <td class="mono">${holding.marketValue === null ? "—" : holding.marketValue.toLocaleString()}</td>
          <td class="mono">${percent(holding.currentWeightPct)}</td>
          <td><span class="tag ${holding.freshness === "fresh" ? "ok-tag" : "danger-tag"}">${holding.freshness}</span></td>
          <td>${statusTag(holding.decision)}${holding.noDecisionReasons.length ? `<span class="review-reason">${holding.noDecisionReasons.join(" · ")}</span>` : ""}</td>
        </tr>`).join("")}</tbody>
      </table></div>`;
  const exposureRows = [
    ...review.exposure.sectors.map((row) => ({ ...row, kind: "sector" })),
    ...review.exposure.themes.map((row) => ({ ...row, kind: "theme" })),
  ];
  const exposure = exposureRows.length === 0
    ? `<p class="review-empty">No classified exposure.</p>`
    : `<div class="exposure-list">${exposureRows.map((row) => `<span class="exposure-item"><i>${row.kind}</i><b>${row.name}</b><span class="mono">${percent(row.weightPct)}</span></span>`).join("")}</div>`;
  const checkpoints = review.checkpoints.length === 0
    ? `<p class="review-empty">No registered plan checkpoints.</p>`
    : `<div class="review-table-wrap" role="region" aria-label="Plan checkpoints" tabindex="0"><table class="review-table">
        <thead><tr><th>Plan</th><th>Horizon</th><th>Checkpoint</th><th>Band</th><th>Decision</th></tr></thead>
        <tbody>${review.checkpoints.map((checkpoint) => `<tr>
          <td class="mono">${checkpoint.symbol}</td>
          <td class="mono">${checkpoint.horizonMonths}mo</td>
          <td>${checkpoint.checkpointStatus}</td>
          <td>${checkpoint.bandState}</td>
          <td>${statusTag(checkpoint.decision)}${checkpoint.noDecisionReasons.length ? `<span class="review-reason">${checkpoint.noDecisionReasons.join(" · ")}</span>` : ""}</td>
        </tr>`).join("")}</tbody>
      </table></div>`;
  const recommendations = review.recommendations.length === 0
    ? `<p class="review-empty">No recommendation candidates.</p>`
    : `<div class="review-table-wrap" role="region" aria-label="Recommendation candidates" tabindex="0"><table class="review-table">
        <thead><tr><th>Symbol</th><th>Direction</th><th>Current</th><th>Permitted range</th><th>Two-key later</th><th>Decision</th></tr></thead>
        <tbody>${review.recommendations.map((recommendation) => `<tr>
          <td class="mono">${recommendation.symbol}</td>
          <td>${recommendation.direction}</td>
          <td class="mono">${percent(recommendation.currentWeightPct)}</td>
          <td class="mono">${recommendation.minWeightPct === null || recommendation.maxWeightPct === null ? "—" : `${percent(recommendation.minWeightPct)}–${percent(recommendation.maxWeightPct)}`}</td>
          <td>${recommendation.requiresTwoKey ? "required at proposal boundary" : "no"}</td>
          <td>${statusTag(recommendation.decision)}${recommendation.noDecisionReasons.length ? `<span class="review-reason">${recommendation.noDecisionReasons.join(" · ")}</span>` : ""}</td>
        </tr>`).join("")}</tbody>
      </table></div>`;

  document.getElementById("review-body").innerHTML = `
    <div class="review-banner">
      <div><span class="review-kicker">HUMAN REVIEW REQUIRED</span><strong>${review.decision}</strong></div>
      <dl>
        <div><dt>evidence date</dt><dd>${review.evidenceDate}</dd></div>
        <div><dt>benchmark window</dt><dd>${review.benchmark.windowStartDate} → ${review.benchmark.windowEndDate}</dd></div>
        <div><dt>portfolio / benchmark</dt><dd>${percent(review.benchmark.portfolioReturnPct)} / ${percent(review.benchmark.benchmarkReturnPct)}</dd></div>
      </dl>
    </div>
    ${reasons}
    <div class="review-grid">
      <article class="review-panel review-wide"><h3>Current holdings</h3>${holdings}</article>
      <article class="review-panel"><h3>Exposure</h3>${exposure}</article>
      <article class="review-panel review-wide"><h3>Plan checkpoints</h3>${checkpoints}</article>
      <article class="review-panel review-wide"><h3>Recommendation candidates</h3>${recommendations}</article>
      <article class="review-panel provenance">
        <h3>Provenance</h3>
        <dl>
          <div><dt>review</dt><dd>${review.reviewId}</dd></div>
          <div><dt>pack</dt><dd>${review.packHash}</dd></div>
          <div><dt>benchmark</dt><dd>${review.provenance.benchmarkId}</dd></div>
          <div><dt>paper book</dt><dd>${review.provenance.paperBookId}</dd></div>
          <div><dt>policy</dt><dd>${review.provenance.policyVersion}</dd></div>
          <div><dt>source</dt><dd>${review.provenance.sourceDigests.join(", ")}</dd></div>
          <div><dt>config</dt><dd>${review.provenance.configDigests.join(", ")}</dd></div>
          <div><dt>plans</dt><dd>${review.provenance.planHashes.join(", ")}</dd></div>
        </dl>
      </article>
      <article class="review-panel"><h3>Residual risk</h3><ul>${review.residualRisks.map((risk) => `<li>${risk}</li>`).join("")}</ul></article>
    </div>`;
}
