// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import type { CostConfig } from "./cost-ruler";
import { frictionFor } from "./cost-ruler";
import { PaperBook } from "./paper-book";

const COSTS: CostConfig = { frictionBps: { kr: 25, us: 15, coin: 30 } };
const T0 = 1_700_000_000_000;

function newBook(capital = 1_000_000): PaperBook {
  return new PaperBook(COSTS, { market: "kr", capital });
}

describe("cost ruler", () => {
  test("charges bps of notional per market", () => {
    expect(frictionFor(COSTS, "kr", 1_000_000)).toBe(2_500);
    expect(frictionFor(COSTS, "us", 1_000_000)).toBe(1_500);
    expect(frictionFor(COSTS, "kr", -1_000_000)).toBe(2_500); // sells pay too
  });
});

describe("PaperBook", () => {
  test("entry fill: position opened, friction charged to cash", () => {
    const book = newBook();
    const fills = book.applyTargets([{ symbol: "A", weightPct: 10 }], { A: 100 }, T0);
    expect(fills).toHaveLength(1);
    expect(fills[0]!.side).toBe("buy");
    const pos = book.position("A")!;
    expect(pos.qty * 100).toBeCloseTo(100_000, 0);
    expect(book.cumulativeFriction).toBeCloseTo(250, 0); // 25bp of 100k
    expect(book.equity({ A: 100 })).toBeCloseTo(1_000_000 - 250, 0);
  });

  test("chain-linked excess: book +10% while bench +20% reads −10, not +10", () => {
    const book = newBook();
    book.mark({}, 100); // anchor bench
    book.applyTargets([{ symbol: "A", weightPct: 100 }], { A: 100 }, T0);
    book.mark({ A: 110 }, 120);
    // friction makes the book slightly under +10%
    expect(book.excessReturnPct()).toBeLessThan(-9.9);
    expect(book.excessReturnPct()).toBeGreaterThan(-11);
  });

  test("add blends the basis; partial take keeps it", () => {
    const book = newBook();
    book.applyTargets([{ symbol: "A", weightPct: 10 }], { A: 100 }, T0);
    const equityAt80 = book.equity({ A: 80 });
    // double the target weight at a lower price — an ADD
    book.applyTargets([{ symbol: "A", weightPct: 20 }], { A: 80 }, T0 + 1);
    const afterAdd = book.position("A")!;
    expect(afterAdd.basisPrice).toBeLessThan(100);
    expect(afterAdd.basisPrice).toBeGreaterThan(80);
    expect(afterAdd.qty * 80).toBeCloseTo(0.2 * equityAt80, -1);

    const basisBeforeTake = afterAdd.basisPrice;
    book.applyTargets([{ symbol: "A", weightPct: 10 }], { A: 90 }, T0 + 2);
    expect(book.position("A")!.basisPrice).toBe(basisBeforeTake);
  });

  test("returnVsBasisPct measures against the blended basis", () => {
    const book = newBook();
    book.applyTargets([{ symbol: "A", weightPct: 10 }], { A: 100 }, T0);
    expect(book.returnVsBasisPct("A", 80)).toBeCloseTo(-20);
    expect(book.returnVsBasisPct("MISSING", 80)).toBeNull();
  });

  test("kill flattens through the audited path and the stop persists", () => {
    const book = newBook();
    book.applyTargets([{ symbol: "A", weightPct: 50 }], { A: 100 }, T0);
    const fills = book.kill({ A: 90 }, T0 + 1, "early-stop -8%");
    expect(fills[0]!.side).toBe("sell");
    expect(book.position("A")).toBeNull();
    expect(book.stoppedAt).toBe(T0 + 1);

    // stopped book refuses new targets
    expect(() => book.applyTargets([{ symbol: "B", weightPct: 10 }], { B: 50 }, T0 + 2)).toThrow(/stopped/);

    // ... and the stop survives a restart (serialize → deserialize)
    const revived = PaperBook.fromJSON(COSTS, book.toJSON());
    expect(revived.stoppedAt).toBe(T0 + 1);
    expect(() => revived.applyTargets([{ symbol: "B", weightPct: 10 }], { B: 50 }, T0 + 3)).toThrow(/stopped/);
  });

  test("refuses to mark or trade without a price for a held position", () => {
    const book = newBook();
    book.applyTargets([{ symbol: "A", weightPct: 10 }], { A: 100 }, T0);
    expect(() => book.equity({})).toThrow(/no price/);
    expect(() => book.applyTargets([{ symbol: "A", weightPct: 0 }], {}, T0 + 1)).toThrow(/no price/);
  });
});
