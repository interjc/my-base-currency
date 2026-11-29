import { describe, expect, it } from "vitest";

import {
  MAX_AMOUNT,
  convertAmount,
  getEffectiveTargetCurrencies,
  mergePersistedTargets,
  mergeTargetSelection,
  moveCurrencyToFront,
  parseAmount,
  parseAmountInput,
  resolveUsablePreferences,
  sanitizeStoredPreferences,
  sortCurrencyCodes,
} from "./currency";

const currencies = new Set(["USD", "CNY", "EUR", "JPY", "GBP", "AUD"]);

describe("convertAmount", () => {
  it("calculates a cross-rate from the USD-normalized table", () => {
    const result = convertAmount(10, "EUR", "CNY", {
      USD: 1,
      EUR: 0.8,
      CNY: 7.2,
    });

    expect(result).toBe(90);
  });

  it("returns null for unavailable or invalid rates", () => {
    expect(convertAmount(10, "USD", "CNY", { USD: 1 })).toBeNull();
    expect(convertAmount(-1, "USD", "CNY", { USD: 1, CNY: 7 })).toBeNull();
    expect(convertAmount(MAX_AMOUNT, "USD", "CNY", { USD: 1, CNY: 1e300 })).toBeNull();
  });
});

describe("preferences", () => {
  it("normalizes, deduplicates, validates, and caps targets", () => {
    expect(
      sanitizeStoredPreferences({
        locale: "en",
        inputCurrency: "eur",
        targetCurrencies: ["cny", "JPY", "CNY", "GBP", "AUD", "USD", "XXX"],
      }),
    ).toEqual({
      inputCurrency: "EUR",
      targetCurrencies: ["CNY", "JPY", "GBP", "AUD", "USD"],
    });
  });

  it("uses CNY as the effective target when none is stored", () => {
    const preferences = resolveUsablePreferences(sanitizeStoredPreferences({}), currencies);
    expect(getEffectiveTargetCurrencies(preferences, currencies)).toEqual(["CNY"]);
  });

  it("moves a selected currency to the front and keeps the rest", () => {
    expect(moveCurrencyToFront(["CNY", "JPY", "EUR"], "jpy")).toEqual(["JPY", "CNY", "EUR"]);
    expect(moveCurrencyToFront(["CNY", "JPY"], "GBP")).toEqual(["CNY", "JPY"]);
  });

  it("keeps the current order when merging a settings selection", () => {
    expect(mergeTargetSelection(["JPY", "CNY"], ["CNY", "JPY", "EUR"])).toEqual([
      "JPY",
      "CNY",
      "EUR",
    ]);
  });

  it("validates stored codes structurally and keeps unavailable codes", () => {
    expect(sanitizeStoredPreferences({
      inputCurrency: "jp",
      targetCurrencies: ["JPY", "zzz", "jpy", 42, "usd", "CNY", "EUR", "AUD", "GBP"],
    })).toEqual({
      inputCurrency: "USD",
      targetCurrencies: ["JPY", "ZZZ", "USD", "CNY", "EUR"],
    });
    expect(sanitizeStoredPreferences(null)).toEqual({ inputCurrency: "USD", targetCurrencies: [] });
  });

  it("resolves usable currencies without mutating stored preferences", () => {
    const stored = sanitizeStoredPreferences({
      inputCurrency: "JPY",
      targetCurrencies: ["CNY", "JPY", "EUR"],
    });
    const available = new Set(["USD", "CNY", "EUR"]);
    expect(resolveUsablePreferences(stored, available)).toEqual({
      inputCurrency: "USD",
      targetCurrencies: ["CNY", "EUR"],
    });
    expect(resolveUsablePreferences(stored, currencies)).toEqual(stored);
    expect(stored.targetCurrencies).toEqual(["CNY", "JPY", "EUR"]);
  });

  it("merges visible edits before unavailable codes and caps the result", () => {
    const stored = ["JPY", "CNY", "ZZZ", "AAA", "USD"];
    const available = new Set(["USD", "CNY", "EUR", "GBP"]);
    expect(mergePersistedTargets(["GBP", "EUR", "GBP"], stored, available))
      .toEqual(["GBP", "EUR", "JPY", "ZZZ", "AAA"]);
    expect(mergePersistedTargets(["GBP", "EUR", "JPY", "USD"], stored, available))
      .toEqual(["GBP", "EUR", "JPY", "USD", "ZZZ"]);
  });

  it("drops an unavailable target when five visible targets fill every slot", () => {
    const visible = ["CNY", "USD", "EUR", "GBP", "AUD"];
    expect(mergePersistedTargets(visible, ["JPY"], new Set(visible))).toEqual(visible);
  });

  it("keeps unavailable targets when restoring an empty visible target selection", () => {
    expect(mergePersistedTargets([], ["JPY", "EUR"], new Set(["USD", "CNY", "EUR"]))).toEqual(["JPY"]);
  });
});

describe("parseAmountInput", () => {
  it.each([
    ["1,234.56", 1234.56], ["1.234,56", 1234.56], ["1,000.00", 1000],
    ["1,299", 1299], ["12,345", 12345], ["1,234,567", 1234567],
    ["64,5", 64.5], ["0,25", 0.25], ["1,2345", 1.2345],
    ["0,250", 0.25], ["0,000", 0], ["000,123", 0.123],
    ["1,", 1], [",5", 0.5], ["1,234.", 1234], ["1,00", 1],
    ["1.299", 1.299], ["1.234.567", 1234567],
    ["12 345", 12345], ["1 234,5", 1234.5], ["12\u202f345\u00a0678", 12345678],
    ["　１，２３４．５６　", 1234.56], ["１　２３４。５", 1234.5],
    ["６４､５", 64.5], ["１、２３４", 1234],
    [".5", 0.5], ["12.", 12], ["0", 0], ["1,000,000,000,000,000", MAX_AMOUNT],
  ])("parses %s as %s", (input, amount) => {
    expect(parseAmountInput(input)).toEqual({ ok: true, amount });
    expect(parseAmount(input)).toBe(amount);
  });

  it.each([
    "1,23.4", "1,23,456", "1.23.456", "12 34", "12\n99", "1  234",
    "0,123,456", "0.123.456", "0 123", "000,123.45", "01 234", "-5", "+5", "$10", ".", "1e3",
  ])(
    "rejects %s",
    (input) => {
      expect(parseAmountInput(input)).toEqual({ ok: false, reason: "invalid" });
      expect(parseAmount(input)).toBeNull();
    },
  );

  it("distinguishes an empty amount from one above the maximum", () => {
    expect(parseAmountInput("　 ")).toEqual({ ok: false, reason: "empty" });
    for (const input of ["1000000000000001", "1000000000000000.01", "9".repeat(310)]) {
      expect(parseAmountInput(input)).toEqual({ ok: false, reason: "too_large" });
    }
  });

  it("allows input below or equal to the limit even when it rounds to the limit", () => {
    expect(parseAmountInput("999999999999999.99")).toEqual({ ok: true, amount: MAX_AMOUNT });
    expect(parseAmountInput("1000000000000000.0")).toEqual({ ok: true, amount: MAX_AMOUNT });
    expect(parseAmountInput("1000000000000000.01")).toEqual({ ok: false, reason: "too_large" });
  });
});

describe("sortCurrencyCodes", () => {
  it("places major currencies first and alphabetizes the remainder", () => {
    expect(sortCurrencyCodes(["ZAR", "JPY", "AED", "CNY", "USD", "NOK", "EUR"])).toEqual([
      "USD",
      "CNY",
      "EUR",
      "JPY",
      "AED",
      "NOK",
      "ZAR",
    ]);
  });
});
