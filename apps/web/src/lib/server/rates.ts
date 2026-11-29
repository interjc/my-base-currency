import { MAX_RATE_SYMBOLS } from "../rate-symbols";

export const UPSTREAM_RATES_URL = "https://open.er-api.com/v6/latest/USD";
export const RATE_CACHE_KEY = "rates:usd:v1";
export const RATE_FRESHNESS_MS = 60 * 60 * 1_000;
export const RATE_RETENTION_SECONDS = 48 * 60 * 60;

const MIN_UNIX_TIMESTAMP = 946_684_800;
const SECONDS_PER_DAY = 24 * 60 * 60;
const MAX_CACHE_CLOCK_SKEW_MS = 5 * 60 * 1_000;
const MAX_UPSTREAM_BODY_BYTES = 1_000_000;

export interface RateCache {
  get<T>(key: string, type: "json"): Promise<T | null>;
  put(
    key: string,
    value: string,
    options: { expirationTtl: number },
  ): Promise<void>;
}

export interface CachedRateTable {
  baseCode: "USD";
  rates: Record<string, number>;
  sourceUpdatedAt: number;
  sourceNextUpdateAt: number;
  cachedAt: number;
}

export interface ExchangeRateResult extends CachedRateTable {
  cacheStatus: "hit" | "miss" | "stale";
}

export function parseSymbolsParam(value: string | null): string[] | null {
  if (value === null) return null;

  const symbols = new Set<string>();
  for (const part of value.split(",")) {
    const code = part.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) return null;
    if (code === "USD") continue;

    symbols.add(code);
    if (symbols.size > MAX_RATE_SYMBOLS) return null;
  }
  return [...symbols].sort();
}

export function selectRates(
  table: CachedRateTable["rates"],
  symbols: readonly string[],
): { rates: CachedRateTable["rates"]; missing: string[] } {
  const rates: CachedRateTable["rates"] = { USD: 1 };
  const missing: string[] = [];
  for (const code of symbols) {
    if (code === "USD") continue;
    if (Object.hasOwn(table, code)) {
      rates[code] = table[code];
    } else {
      missing.push(code);
    }
  }
  return { rates, missing };
}

export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("Origin");
  return request.headers.get("Sec-Fetch-Site") === "same-origin" &&
    (origin === null || origin === new URL(request.url).origin);
}

interface GetExchangeRatesOptions {
  fetcher?: typeof fetch;
  now?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function normalizeRates(value: unknown): Record<string, number> | null {
  if (!isRecord(value) || (Object.hasOwn(value, "USD") && value.USD !== 1)) {
    return null;
  }

  const validEntries = Object.entries(value).filter(
    (entry): entry is [string, number] =>
      /^[A-Z]{3}$/.test(entry[0]) && isPositiveFiniteNumber(entry[1]),
  );
  const rates: Record<string, number> = Object.fromEntries(validEntries);
  rates.USD = 1;

  return isPositiveFiniteNumber(rates.CNY) ? rates : null;
}

function isNumberInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && value >= min && value <= max;
}

function normalizeRateTable(value: unknown, now: number): CachedRateTable | null {
  if (!isRecord(value) || value.baseCode !== "USD") {
    return null;
  }

  const rates = normalizeRates(value.rates);
  const { sourceUpdatedAt, sourceNextUpdateAt, cachedAt } = value;
  if (
    !rates ||
    !isNumberInRange(sourceUpdatedAt, MIN_UNIX_TIMESTAMP, now / 1_000 + 7 * SECONDS_PER_DAY) ||
    !Number.isInteger(sourceUpdatedAt) ||
    !isNumberInRange(sourceNextUpdateAt, sourceUpdatedAt, sourceUpdatedAt + 30 * SECONDS_PER_DAY) ||
    !Number.isInteger(sourceNextUpdateAt) ||
    !isNumberInRange(cachedAt, MIN_UNIX_TIMESTAMP * 1_000, now + MAX_CACHE_CLOCK_SKEW_MS)
  ) {
    return null;
  }

  return {
    baseCode: "USD",
    rates,
    sourceUpdatedAt,
    sourceNextUpdateAt,
    cachedAt,
  };
}

export function parseUpstreamRates(value: unknown, cachedAt: number): CachedRateTable {
  if (!isRecord(value) || value.result !== "success") {
    throw new Error("The upstream response does not report success.");
  }

  const table = normalizeRateTable({
    baseCode: value.base_code,
    rates: value.rates,
    sourceUpdatedAt: value.time_last_update_unix,
    sourceNextUpdateAt: value.time_next_update_unix,
    cachedAt,
  }, cachedAt);
  if (!table) {
    throw new Error("The upstream response does not contain a valid USD rate table.");
  }

  return table;
}

function rateCacheControl(result: ExchangeRateResult, now: number): string {
  if (result.cacheStatus === "stale") {
    return "no-store";
  }

  const remaining = Math.floor((result.cachedAt + RATE_FRESHNESS_MS - now) / 1_000);
  const maxAge = Math.min(300, Math.max(0, remaining));
  return maxAge === 0 ? "no-cache" : `private, max-age=${maxAge}`;
}

export function rateResponseHeaders(result: ExchangeRateResult, now: number): HeadersInit {
  return {
    "Cache-Control": rateCacheControl(result, now),
    "Content-Type": "application/json; charset=utf-8",
    Vary: "Sec-Fetch-Site, Origin",
  };
}

export function rateErrorResponse(status: number, error: string, message?: string): Response {
  return Response.json(message === undefined ? { error } : { error, message }, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

export function ratesUnavailableResponse(error: unknown): Response {
  console.error("Unable to serve exchange rates.", error);
  return rateErrorResponse(503, "rates_unavailable", "Exchange rates are temporarily unavailable.");
}

async function readCachedRates(cache: RateCache, now: number): Promise<CachedRateTable | null> {
  try {
    const value = await cache.get<unknown>(RATE_CACHE_KEY, "json");
    return normalizeRateTable(value, now);
  } catch (error) {
    console.error("Unable to read the exchange-rate cache.", error);
    return null;
  }
}

async function readUpstreamBody(response: Response): Promise<string> {
  if (Number(response.headers.get("content-length")) > MAX_UPSTREAM_BODY_BYTES) {
    void response.body?.cancel().catch(() => {});
    throw new Error("The upstream response is too large.");
  }

  if (!response.body) {
    throw new Error("The upstream response has no body.");
  }

  const reader = response.body.getReader();
  let body = new Uint8Array(0);
  let bytesRead = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        return new TextDecoder().decode(body.subarray(0, bytesRead));
      }

      const nextLength = bytesRead + value.byteLength;
      if (nextLength > MAX_UPSTREAM_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        throw new Error("The upstream response is too large.");
      }

      if (nextLength > body.length) {
        const capacity = Math.min(MAX_UPSTREAM_BODY_BYTES, Math.max(nextLength, body.length * 2));
        const expanded = new Uint8Array(capacity);
        expanded.set(body);
        body = expanded;
      }

      body.set(value, bytesRead);
      bytesRead = nextLength;
    }
  } finally {
    reader.releaseLock();
  }
}

async function refreshRates(
  cache: RateCache,
  fetcher: typeof fetch,
  now: number,
): Promise<CachedRateTable> {
  const response = await fetcher(UPSTREAM_RATES_URL, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });

  if (!response.ok) {
    throw new Error(`The upstream service returned HTTP ${response.status}.`);
  }

  const body = await readUpstreamBody(response);
  const fresh = parseUpstreamRates(JSON.parse(body), now);

  try {
    await cache.put(RATE_CACHE_KEY, JSON.stringify(fresh), {
      expirationTtl: RATE_RETENTION_SECONDS,
    });
  } catch (error) {
    console.error("Unable to update the exchange-rate cache.", error);
  }

  return fresh;
}

export async function getExchangeRates(
  cache: RateCache,
  options: GetExchangeRatesOptions = {},
): Promise<ExchangeRateResult> {
  const now = options.now ?? Date.now();
  const cached = await readCachedRates(cache, now);
  const cacheAge = cached ? now - cached.cachedAt : Number.POSITIVE_INFINITY;

  if (cached && cacheAge >= 0 && cacheAge < RATE_FRESHNESS_MS) {
    return { ...cached, cacheStatus: "hit" };
  }

  try {
    // Refreshes are intentionally not coalesced through a module-level promise:
    // Workers ties I/O to the request that started it, so a shared promise can
    // stall or cancel other requests. Traffic is low and duplicate KV writes of
    // the same validated table are harmless.
    const fresh = await refreshRates(cache, options.fetcher ?? fetch, now);
    return { ...fresh, cacheStatus: "miss" };
  } catch (error) {
    if (cached) {
      const staleAge = now - cached.cachedAt;
      if (staleAge >= -MAX_CACHE_CLOCK_SKEW_MS && staleAge < RATE_RETENTION_SECONDS * 1_000) {
        console.error("Using stale exchange rates after an upstream failure.", error);
        return { ...cached, cacheStatus: "stale" };
      }
    }

    throw new Error("Exchange rates are currently unavailable.", { cause: error });
  }
}
