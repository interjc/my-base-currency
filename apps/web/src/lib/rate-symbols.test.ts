import { describe, expect, it } from "vitest";

import { sanitizeStoredPreferences } from "./currency";
import { batchRateSymbols, getRateSymbols } from "./rate-symbols";

describe("getRateSymbols", () => {
  it("deduplicates and sorts the current input and targets", () => {
    expect(getRateSymbols(["USD", "JPY", "CNY", "USD"])).toEqual(["CNY", "JPY", "USD"]);
  });

  it("skips rates already loaded or settled", () => {
    const loaded = new Map([["USD", 1], ["CNY", 7]]);
    const settled = new Set(["JPY"]);
    expect(getRateSymbols(["USD", "JPY", "CNY", "EUR"], (code) => loaded.has(code) || settled.has(code)))
      .toEqual(["EUR"]);
  });

  it("needs at most six distinct codes even with overlong stored preferences", () => {
    const { inputCurrency, targetCurrencies } = sanitizeStoredPreferences({
      inputCurrency: "CAD",
      targetCurrencies: ["CNY", "EUR", "GBP", "JPY", "AUD", "CHF"],
    });
    expect(getRateSymbols([inputCurrency, ...targetCurrencies])).toEqual(["AUD", "CAD", "CNY", "EUR", "GBP", "JPY"]);
  });
});

describe("batchRateSymbols", () => {
  it("splits distinct codes into batches of at most six non-USD symbols", () => {
    expect(batchRateSymbols(["USD", "JPY", "CNY", "USD", "EUR", "CAD", "AUD", "GBP", "CHF", "NZD", "JPY"]))
      .toEqual([["AUD", "CAD", "CHF", "CNY", "EUR", "GBP", "USD"], ["JPY", "NZD"]]);
  });

  it("preserves a USD-only batch and skips empty requests", () => {
    expect(batchRateSymbols(["USD"])).toEqual([["USD"]]);
    expect(batchRateSymbols([])).toEqual([]);
  });
});
