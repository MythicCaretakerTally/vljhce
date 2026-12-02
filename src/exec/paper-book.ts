// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * PaperBook — audited accounting path (ENGINE-DESIGN §6).
 *
 * Lessons enforced in code:
 * - chain-linked bookIndex AND benchIndex from inception; excess = the two
 *   since-inception legs measured on the SAME window (the benchIndex bug
 *   reported +10% for a book trailing by 10 points)
 * - the kill switch is applyTargets([]) through this same path — liquidation
 *   never computes equity a second way
 * - a stop is persisted in book state (stoppedAt) and survives restarts; a
 *   stopped book refuses every further target change
 * - adds re-anchor a blended basis; the basis is what band triggers measure
 *   against
 */
import type { Market } from "../data/price-store";
import type { CostConfig } from "./cost-ruler";
import { frictionFor } from "./cost-ruler";

export interface Position {
  symbol: string;
  qty: number;
  /** Blended average entry price — re-anchored by adds, never by marks. */
  basisPrice: number;
}

export interface Fill {
  ts: number;
  symbol: string;
  side: "buy" | "sell";
  qty: number;
  price: number;
  frictionPaid: number;
}

export interface BookState {
  market: Market;
  cash: number;
  positions: Position[];
  bookIndex: number;
  benchIndex: number;
  lastEquity: number;
  lastBench: number | null;
  cumulativeFriction: number;
  stoppedAt: number | null;
  stopReason: string | null;
}

export interface TargetWeight {
  symbol: string;
  weightPct: number;
}

export class PaperBook {
  private state: BookState;

  constructor(
    private readonly costs: CostConfig,
    init: { market: Market; capital: number },
  ) {
    this.state = {
      market: init.market,
      cash: init.capital,
      positions: [],
      bookIndex: 1,
      benchIndex: 1,
      lastEquity: init.capital,
      lastBench: null,
      cumulativeFriction: 0,
      stoppedAt: null,
      stopReason: null,
    };
  }

  static fromJSON(costs: CostConfig, json: string): PaperBook {
    const book = new PaperBook(costs, { market: "kr", capital: 0 });
    book.state = JSON.parse(json) as BookState;
    return book;
  }

  toJSON(): string {
    return JSON.stringify(this.state);
  }

  get stoppedAt(): number | null {
    return this.state.stoppedAt;
  }

  get cumulativeFriction(): number {
    return this.state.cumulativeFriction;
  }

  position(symbol: string): Position | null {
    return this.state.positions.find((p) => p.symbol === symbol) ?? null;
  }

  equity(prices: Record<string, number>): number {
    let equity = this.state.cash;
    for (const pos of this.state.positions) {
      const price = prices[pos.symbol];
      if (price === undefined) throw new Error(`no price for held position ${pos.symbol} — refusing to mark`);
      equity += pos.qty * price;
    }
    return equity;
  }

  /** Signed return vs the blended basis — the quantity band triggers measure. */
  returnVsBasisPct(symbol: string, price: number): number | null {
    const pos = this.position(symbol);
    return pos ? (price / pos.basisPrice - 1) * 100 : null;
  }

  /** Daily mark: chain-links both legs on the same window. */
  mark(prices: Record<string, number>, benchLevel: number): void {
    const equity = this.equity(prices);
    if (this.state.lastEquity > 0) this.state.bookIndex *= equity / this.state.lastEquity;
    if (this.state.lastBench !== null && this.state.lastBench > 0) {
      this.state.benchIndex *= benchLevel / this.state.lastBench;
    }
    this.state.lastEquity = equity;
    this.state.lastBench = benchLevel;
  }

  /** Since-inception excess: book leg minus bench leg, same window (C4). */
  excessReturnPct(): number {
    return (this.state.bookIndex - 1) * 100 - (this.state.benchIndex - 1) * 100;
  }

  /**
   * The ONLY way holdings change. Rebalances to the given weights; the kill
   * switch is applyTargets([], …). A stopped book refuses everything.
   */
  applyTargets(targets: TargetWeight[], prices: Record<string, number>, ts: number): Fill[] {
    if (this.state.stoppedAt !== null) {
      throw new Error(`book stopped at ${this.state.stoppedAt} (${this.state.stopReason}); targets refused`);
    }
    const equity = this.equity(prices);
    const fills: Fill[] = [];
    const targetBySymbol = new Map(targets.map((t) => [t.symbol, t.weightPct]));
    const symbols = new Set([...this.state.positions.map((p) => p.symbol), ...targetBySymbol.keys()]);

    for (const symbol of symbols) {
      const price = prices[symbol];
      if (price === undefined) throw new Error(`no price for ${symbol} — refusing to trade`);
      const current = this.position(symbol);
      const currentQty = current?.qty ?? 0;
      const targetQty = ((targetBySymbol.get(symbol) ?? 0) / 100) * equity / price;
      const deltaQty = targetQty - currentQty;
      if (Math.abs(deltaQty * price) < 1e-9) continue;

      const notional = Math.abs(deltaQty) * price;
      const friction = frictionFor(this.costs, this.state.market, notional);
      this.state.cash -= deltaQty * price + friction;
      this.state.cumulativeFriction += friction;

      if (targetQty <= 1e-12) {
        this.state.positions = this.state.positions.filter((p) => p.symbol !== symbol);
      } else if (current === null) {
        this.state.positions = [...this.state.positions, { symbol, qty: targetQty, basisPrice: price }];
      } else if (deltaQty > 0) {
        // Add: blend the basis — never widen the measured stop by re-striking it.
        const blended = (current.basisPrice * currentQty + price * deltaQty) / targetQty;
        this.state.positions = this.state.positions.map((p) =>
          p.symbol === symbol ? { ...p, qty: targetQty, basisPrice: blended } : p,
        );
      } else {
        // Partial take: qty falls, basis unchanged.
        this.state.positions = this.state.positions.map((p) => (p.symbol === symbol ? { ...p, qty: targetQty } : p));
      }
      fills.push({ ts, symbol, side: deltaQty > 0 ? "buy" : "sell", qty: Math.abs(deltaQty), price, frictionPaid: friction });
    }
    return fills;
  }

  /** Kill switch: flatten through the audited path, then persist the stop. */
  kill(prices: Record<string, number>, ts: number, reason: string): Fill[] {
    const fills = this.applyTargets([], prices, ts);
    this.state.stoppedAt = ts;
    this.state.stopReason = reason;
    return fills;
  }
}
