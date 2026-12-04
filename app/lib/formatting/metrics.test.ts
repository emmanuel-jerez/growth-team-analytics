import { describe, expect, it } from "vitest";
import {
  addNullableToPresentTotal,
  divideNullableMetric,
  formatCompactCurrency,
  formatCount,
  formatCurrency,
  formatDateShort,
  formatMissingNumber,
  formatNullableCurrency,
  formatNullableInteger,
  formatNullablePreciseCurrency,
  formatNullableRatio,
  formatPreciseCurrency,
  parseNullableNumber,
} from "./metrics";

describe("parseNullableNumber", () => {
  it("returns null for missing and non-finite values", () => {
    expect(parseNullableNumber(null)).toBeNull();
    expect(parseNullableNumber("not-a-number")).toBeNull();
  });

  it("parses finite numeric strings", () => {
    expect(parseNullableNumber("123.45")).toBe(123.45);
  });
});

describe("addNullableToPresentTotal", () => {
  it("keeps a missing aggregate missing until a present value appears", () => {
    expect(addNullableToPresentTotal(null, null)).toBeNull();
    expect(addNullableToPresentTotal(null, 12)).toBe(12);
  });

  it("treats null additions as absent once an aggregate exists", () => {
    expect(addNullableToPresentTotal(10, null)).toBe(10);
    expect(addNullableToPresentTotal(10, 5)).toBe(15);
  });
});

describe("divideNullableMetric", () => {
  it("returns null for missing values and non-positive denominators", () => {
    expect(divideNullableMetric(null, 10)).toBeNull();
    expect(divideNullableMetric(10, null)).toBeNull();
    expect(divideNullableMetric(10, 0)).toBeNull();
    expect(divideNullableMetric(10, -1)).toBeNull();
  });

  it("divides finite present values", () => {
    expect(divideNullableMetric(15, 3)).toBe(5);
  });
});

describe("nullable display formatters", () => {
  it("render missing values consistently", () => {
    expect(formatMissingNumber()).toBe("—");
    expect(formatNullableCurrency(null)).toBe("—");
    expect(formatNullablePreciseCurrency(null)).toBe("—");
    expect(formatNullableRatio(null)).toBe("—");
    expect(formatNullableRatio(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatNullableInteger(null)).toBe("—");
  });

  it("formats zero as a present value", () => {
    expect(formatNullableCurrency(0)).toBe("$0");
    expect(formatNullablePreciseCurrency(0)).toBe("$0.00");
    expect(formatNullableRatio(0)).toBe("0.00");
    expect(formatNullableInteger(0)).toBe("0");
  });
});

describe("present display formatters", () => {
  it("formats present currency variants", () => {
    expect(formatCurrency(1234.56)).toBe("$1,235");
    expect(formatCompactCurrency(1234)).toBe("$1.2K");
    expect(formatPreciseCurrency(1234.5)).toBe("$1,234.50");
  });

  it("formats counts and short ISO dates", () => {
    expect(formatCount(1, "day", "days")).toBe("1 day");
    expect(formatCount(2, "day", "days")).toBe("2 days");
    expect(formatDateShort("2026-06-03")).toBe("6/3");
    expect(formatDateShort("not-a-date")).toBe("NaN/NaN");
  });
});
