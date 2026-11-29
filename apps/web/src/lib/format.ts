const currencyFormatters = new Map<string, Intl.NumberFormat>();
const rateFormatters = new Map<string, Intl.NumberFormat>();
const inputFormatters = new Map<string, Intl.NumberFormat>();

export function formatInputAmount(value: number, locale: string): string {
  let formatter = inputFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, { maximumSignificantDigits: 21 });
    inputFormatters.set(locale, formatter);
  }
  return formatter.format(value);
}

export function formatAmount(value: number, currency: string, locale: string): string {
  const magnitude = Math.abs(value);
  const precision = magnitude > 0 && magnitude < 0.0001 ? "tiny"
    : magnitude > 0 && magnitude < 1 ? "fraction"
      : "default";
  const key = `${locale}:${currency}:${precision}`;
  let formatter = currencyFormatters.get(key);
  if (!formatter) {
    const options: Intl.NumberFormatOptions = {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
    };
    if (precision === "tiny") {
      options.maximumSignificantDigits = 3;
    } else if (precision === "fraction") {
      const defaults = new Intl.NumberFormat(locale, options).resolvedOptions();
      options.maximumFractionDigits = Math.max(defaults.maximumFractionDigits ?? 0, 4);
    }
    formatter = new Intl.NumberFormat(locale, options);
    currencyFormatters.set(key, formatter);
  }
  return formatter.format(value);
}

export function formatUnitRate(value: number, input: string, target: string, locale: string): string {
  const tiny = Math.abs(value) > 0 && Math.abs(value) < 0.0001;
  const key = `${locale}:${tiny}`;
  let formatter = rateFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, tiny
      ? { maximumSignificantDigits: 3 }
      : { maximumFractionDigits: 4 });
    rateFormatters.set(key, formatter);
  }
  return `1 ${input} ≈ ${formatter.format(value)} ${target}`;
}
