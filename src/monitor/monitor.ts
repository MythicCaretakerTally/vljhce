/**
 * MonitorDaemon core (ENGINE-DESIGN §7) — deterministic, T0/T1.
 *
 * Everything here PROPOSES or ALERTS; nothing executes. Band notices are
 * drafts for the proposer; anniversary reviews open tasks; the earnings
 * watch arms the ADD blackout; freshness alarms degrade stages to
 * "no new decisions".
 */
import type { HorizonPlan } from "../schemas/plan";
import type { PaperBook } from "../exec/paper-book";
import { activeRow, classifyBand } from "../orders/order-proposer";
import { HORIZON_MONTHS } from "../schemas/plan";
import type { HorizonMonths } from "../schemas/plan";

const DAY = 24 * 60 * 60 * 1000;
const MS_PER_MONTH = 30 * DAY;

export interface BandNotice {
  symbol: string;
  planHash: string;
  band: "stop" | "add" | "take";
  retVsBasisPct: number;
  governingMonths: number;
}

/** Daily band-trigger scan across live plans — draft notices only. */
export function scanBands(
  livePlans: { plan: HorizonPlan; addsUsed: number }[],
  book: PaperBook,
  prices: Record<string, number>,
  ts: number,
): BandNotice[] {
  const notices: BandNotice[] = [];
  for (const { plan, addsUsed } of livePlans) {
    const price = prices[plan.symbol];
    if (price === undefined) continue; // freshness alarm handles missing data; no silent guesses
    const ret = book.returnVsBasisPct(plan.symbol, price);
    if (ret === null) continue;
    const row = activeRow(plan, ts);
    const band = classifyBand(row, ret, addsUsed, plan.addTranchesMax);
    if (band !== null) {
      notices.push({ symbol: plan.symbol, planHash: plan.planHash, band, retVsBasisPct: ret, governingMonths: row.months });
    }
  }
  return notices;
}

/** Horizon anniversaries due at `ts` that have not been reviewed yet. */
export function anniversariesDue(plan: HorizonPlan, ts: number, reviewedMonths: number[]): HorizonMonths[] {
  const reviewed = new Set(reviewedMonths);
  return HORIZON_MONTHS.filter((months) => plan.entry.ts + months * MS_PER_MONTH <= ts && !reviewed.has(months));
}

/**
 * ADD blackout: inside [−daysBefore, +daysAfter] calendar days around any
 * scheduled earnings date. (Calendar-day approximation of the trading-day
 * window — conservative on the wide side.)
 */
export function inEarningsBlackout(
  earningsDates: number[],
  ts: number,
  window: { daysBefore: number; daysAfter: number },
): boolean {
  return earningsDates.some(
    (earningsTs) => ts >= earningsTs - window.daysBefore * DAY && ts <= earningsTs + window.daysAfter * DAY,
  );
}
