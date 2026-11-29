export const MAX_RATE_SYMBOLS = 6;

export function getRateSymbols(
  codes: readonly string[],
  hasRate: (code: string) => boolean = () => false,
): string[] {
  return [...new Set(codes)].filter((code) => !hasRate(code)).sort();
}

export function batchRateSymbols(codes: readonly string[]): string[][] {
  const symbols = getRateSymbols(codes);
  const nonUsd = symbols.filter((code) => code !== "USD");
  const batches: string[][] = [];
  for (let start = 0; start < nonUsd.length; start += MAX_RATE_SYMBOLS) {
    batches.push(nonUsd.slice(start, start + MAX_RATE_SYMBOLS));
  }
  if (symbols.includes("USD")) {
    if (batches.length === 0) batches.push([]);
    batches[0].push("USD");
    batches[0].sort();
  }
  return batches;
}
