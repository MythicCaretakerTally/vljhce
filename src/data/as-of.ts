// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Index immediately after the last value whose timestamp is at or before
 * `asOfTs`. The caller owns the sorted-order invariant.
 */
export function upperBoundAsOf(
  length: number,
  asOfTs: number,
  timestampAt: (index: number) => number,
): number {
  let low = 0;
  let high = length;

  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (timestampAt(middle) <= asOfTs) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low;
}
