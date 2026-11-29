export const DEFAULT_INPUT_CURRENCY = "USD";
export const DEFAULT_TARGET_CURRENCY = "CNY";
export const MAX_TARGET_CURRENCIES = 5;
export const MAX_AMOUNT = 1e15;
export const MAJOR_CURRENCY_CODES = [
  "USD",
  "CNY",
  "EUR",
  "JPY",
  "GBP",
  "HKD",
  "TWD",
  "KRW",
  "SGD",
  "AUD",
  "CAD",
  "CHF",
  "NZD",
  "INR",
  "BRL",
  "MXN",
] as const;

export interface CurrencyPreferences {
  inputCurrency: string;
  targetCurrencies: string[];
}

export interface RateTable {
  [currencyCode: string]: number;
}

export const DEFAULT_PREFERENCES: CurrencyPreferences = {
  inputCurrency: DEFAULT_INPUT_CURRENCY,
  targetCurrencies: [],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCurrencyCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z]{3}$/.test(value);
}

export function sanitizeStoredPreferences(value: unknown): CurrencyPreferences {
  const input = isRecord(value) ? value : {};
  const targets: unknown[] = Array.isArray(input.targetCurrencies) ? input.targetCurrencies : [];
  return {
    inputCurrency: isCurrencyCode(input.inputCurrency) ? input.inputCurrency : DEFAULT_INPUT_CURRENCY,
    targetCurrencies: [...new Set(targets.filter(isCurrencyCode))].slice(0, MAX_TARGET_CURRENCIES),
  };
}

export function resolveUsablePreferences(
  stored: CurrencyPreferences,
  available: ReadonlySet<string>,
): CurrencyPreferences {
  return {
    inputCurrency: available.has(stored.inputCurrency) ? stored.inputCurrency : DEFAULT_INPUT_CURRENCY,
    targetCurrencies: stored.targetCurrencies.filter((code) => available.has(code)),
  };
}

export function mergePersistedTargets(
  visibleTargets: readonly string[],
  storedTargets: readonly string[],
  available: ReadonlySet<string>,
): string[] {
  const unavailableTargets = storedTargets.filter((code) => !available.has(code));
  return [...new Set([...visibleTargets, ...unavailableTargets])].slice(0, MAX_TARGET_CURRENCIES);
}

export function sanitizePreferences(
  value: unknown,
  availableCurrencies: ReadonlySet<string>,
): CurrencyPreferences {
  if (!isRecord(value)) {
    return { ...DEFAULT_PREFERENCES };
  }

  const candidateInput =
    typeof value.inputCurrency === "string"
      ? value.inputCurrency.toUpperCase()
      : DEFAULT_INPUT_CURRENCY;
  const inputCurrency = availableCurrencies.has(candidateInput)
    ? candidateInput
    : DEFAULT_INPUT_CURRENCY;

  const rawTargets = Array.isArray(value.targetCurrencies)
    ? value.targetCurrencies
    : [];
  const targetCurrencies = rawTargets
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.toUpperCase())
    .filter(
      (item, index, items) =>
        availableCurrencies.has(item) && items.indexOf(item) === index,
    )
    .slice(0, MAX_TARGET_CURRENCIES);

  return { inputCurrency, targetCurrencies };
}

export function getEffectiveTargetCurrencies(
  preferences: CurrencyPreferences,
  availableCurrencies: ReadonlySet<string>,
): string[] {
  if (preferences.targetCurrencies.length > 0) {
    return preferences.targetCurrencies;
  }

  return availableCurrencies.has(DEFAULT_TARGET_CURRENCY)
    ? [DEFAULT_TARGET_CURRENCY]
    : [DEFAULT_INPUT_CURRENCY];
}

export function moveCurrencyToFront(codes: string[], code: string): string[] {
  const normalized = code.toUpperCase();
  const rest = codes.filter((item) => item !== normalized);
  if (rest.length === codes.length) {
    return [...codes];
  }
  return [normalized, ...rest];
}

export function mergeTargetSelection(current: string[], selected: string[]): string[] {
  const selectedSet = new Set(selected);
  const kept = current.filter((item) => selectedSet.has(item));
  const keptSet = new Set(kept);
  const added = selected.filter((item) => !keptSet.has(item));
  return [...kept, ...added].slice(0, MAX_TARGET_CURRENCIES);
}

export function convertAmount(
  amount: number,
  inputCurrency: string,
  targetCurrency: string,
  rates: RateTable,
): number | null {
  const inputRate = rates[inputCurrency];
  const targetRate = rates[targetCurrency];

  if (
    !Number.isFinite(amount) ||
    amount < 0 ||
    !Number.isFinite(inputRate) ||
    inputRate <= 0 ||
    !Number.isFinite(targetRate) ||
    targetRate <= 0
  ) {
    return null;
  }

  const converted = (amount / inputRate) * targetRate;
  return Number.isFinite(converted) ? converted : null;
}

export type ParsedAmount =
  | { ok: true; amount: number }
  | { ok: false; reason: "empty" | "invalid" | "too_large" };

function decimalSeparator(value: string): "." | "," | null {
  const dot = value.lastIndexOf(".");
  const comma = value.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) return dot > comma ? "." : ",";

  if (dot >= 0 && dot === value.indexOf(".")) return ".";
  if (comma >= 0 && comma === value.indexOf(",") && !/^\d{1,3},\d{3}$/.test(value)) {
    return ",";
  }
  return null;
}

export function parseAmountInput(value: string): ParsedAmount {
  const normalized = value
    .replace(/[０-９]/g, (digit) => String(digit.charCodeAt(0) - 0xff10))
    .replace(/[．。]/g, ".")
    .replace(/[，､、]/g, ",")
    .replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g, " ")
    .trim();

  if (normalized === "") return { ok: false, reason: "empty" };
  if (!/^[\d., ]+$/.test(normalized)) return { ok: false, reason: "invalid" };

  const decimal = decimalSeparator(normalized);
  const [whole, fraction = "", extra] = decimal ? normalized.split(decimal) : [normalized];
  const validWhole = /^\d*$/.test(whole) || /^\d{1,3}([., ])\d{3}(?:\1\d{3})*$/.test(whole);
  if (extra !== undefined || !validWhole || !/^\d*$/.test(fraction) || !(whole || fraction)) {
    return { ok: false, reason: "invalid" };
  }

  const digits = whole.replace(/[., ]/g, "");
  const amount = Number(`${digits}.${fraction}`);
  // Values just above the limit can round back to MAX_AMOUNT as numbers.
  if (amount > MAX_AMOUNT || (Number(digits) === MAX_AMOUNT && /[1-9]/.test(fraction))) {
    return { ok: false, reason: "too_large" };
  }
  return { ok: true, amount };
}

export function parseAmount(value: string): number | null {
  const result = parseAmountInput(value);
  return result.ok ? result.amount : null;
}

export function sortCurrencyCodes(codes: Iterable<string>): string[] {
  const priority = new Map<string, number>(
    MAJOR_CURRENCY_CODES.map((code, index) => [code, index]),
  );

  return [...codes].sort((left, right) => {
    const leftPriority = priority.get(left);
    const rightPriority = priority.get(right);

    if (leftPriority !== undefined || rightPriority !== undefined) {
      if (leftPriority === undefined) return 1;
      if (rightPriority === undefined) return -1;
      return leftPriority - rightPriority;
    }

    return left.localeCompare(right, "en");
  });
}
