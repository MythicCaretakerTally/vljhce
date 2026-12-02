// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from "vitest";
import { upperBoundAsOf } from "./as-of";

describe("upperBoundAsOf", () => {
  test("returns the visible prefix for exact and out-of-range timestamps", () => {
    const timestamps = [10, 20, 30];

    expect(upperBoundAsOf(timestamps.length, 5, (index) => timestamps[index] ?? Number.POSITIVE_INFINITY)).toBe(0);
    expect(upperBoundAsOf(timestamps.length, 20, (index) => timestamps[index] ?? Number.POSITIVE_INFINITY)).toBe(2);
    expect(upperBoundAsOf(timestamps.length, 40, (index) => timestamps[index] ?? Number.POSITIVE_INFINITY)).toBe(3);
  });

  test("uses logarithmic timestamp reads for a large series", () => {
    const length = 1_048_576;
    let reads = 0;

    const end = upperBoundAsOf(length, length / 2, (index) => {
      reads += 1;
      return index;
    });

    expect(end).toBe(length / 2 + 1);
    expect(reads).toBeLessThanOrEqual(21);
  });
});
