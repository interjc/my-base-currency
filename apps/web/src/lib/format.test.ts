import { describe, expect, it } from "vitest";

import { formatAmount, formatUnitRate } from "./format";

describe("formatAmount", () => {
  it("uses the currency's default fraction digits", () => {
    expect(formatAmount(1500.25, "JPY", "en-US")).toBe("¥1,500");
    expect(formatAmount(1500.25, "KRW", "en-US")).toBe("₩1,500");
    expect(formatAmount(1500.25, "USD", "en-US")).toBe("$1,500.25");
    expect(formatAmount(0, "JPY", "en-US")).toBe("¥0");
    expect(formatAmount(0, "USD", "en-US")).toBe("$0.00");
  });

  it("preserves additional precision below one currency unit", () => {
    expect(formatAmount(0.123456, "JPY", "en-US")).toBe("¥0.1235");
    expect(formatAmount(0.123456, "USD", "en-US")).toBe("$0.1235");
    expect(formatAmount(0.0000123456, "USD", "en-US")).toBe("$0.0000123");
  });
});

describe("formatUnitRate", () => {
  it("formats grouped and tiny rates without a currency symbol", () => {
    expect(formatUnitRate(1500, "USD", "JPY", "en-US")).toBe("1 USD ≈ 1,500 JPY");
    expect(formatUnitRate(0.0000123456, "JPY", "USD", "en-US")).toBe("1 JPY ≈ 0.0000123 USD");
  });
});
