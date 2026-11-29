import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  RATE_CACHE_KEY,
  RATE_FRESHNESS_MS,
  RATE_RETENTION_SECONDS,
  getExchangeRates,
  isSameOriginRequest,
  parseSymbolsParam,
  parseUpstreamRates,
  rateResponseHeaders,
  selectRates,
  type CachedRateTable,
  type RateCache,
} from "./rates";

class MemoryRateCache implements RateCache {
  value: unknown = null;
  putCalls: Array<{ key: string; value: string; expirationTtl: number }> = [];

  async get<T>(_key: string, _type: "json"): Promise<T | null> {
    return this.value as T | null;
  }

  async put(
    key: string,
    value: string,
    options: { expirationTtl: number },
  ): Promise<void> {
    this.value = JSON.parse(value);
    this.putCalls.push({ key, value, expirationTtl: options.expirationTtl });
  }
}

const now = 1_800_000_000_000;
const upstreamPayload = {
  result: "success",
  base_code: "USD",
  time_last_update_unix: 1_799_996_400,
  time_next_update_unix: 1_800_003_600,
  rates: { USD: 1, CNY: 7.1, EUR: 0.9, INVALID: 8, JPY: -1, gbp: 0.8 },
};
const dayInSeconds = 24 * 60 * 60;
const lastUpdate = upstreamPayload.time_last_update_unix;
const nextUpdate = upstreamPayload.time_next_update_unix;
const latestAllowedUpdate = now / 1_000 + 7 * dayInSeconds;
const invalidTimestamps = [
  ["an out-of-range last update", 9e12, 9e12],
  ["a last update before 2000", 946_684_799, nextUpdate],
  ["a last update over seven days ahead", latestAllowedUpdate + 1, latestAllowedUpdate + 1],
  ["a fractional last update", lastUpdate + 0.5, nextUpdate],
  ["a fractional next update", lastUpdate, nextUpdate + 0.5],
  ["a next update before the last update", lastUpdate, lastUpdate - 1],
  ["a next update over thirty days after the last update", lastUpdate, lastUpdate + 30 * dayInSeconds + 1],
] as const;

function cachedRateTable(cachedAt: number): CachedRateTable {
  return {
    baseCode: "USD",
    rates: { USD: 1, CNY: 7, EUR: 0.8 },
    sourceUpdatedAt: lastUpdate,
    sourceNextUpdateAt: nextUpdate,
    cachedAt,
  };
}

function jsonFetcher(payload: unknown, status = 200): typeof fetch {
  return vi.fn(async () =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  ) as unknown as typeof fetch;
}

describe("parseUpstreamRates", () => {
  it("keeps only valid ISO-like positive rates", () => {
    const parsed = parseUpstreamRates(upstreamPayload, now);
    expect(parsed.rates).toEqual({ USD: 1, CNY: 7.1, EUR: 0.9 });
  });

  it("rejects a malformed or unsuccessful table", () => {
    expect(() =>
      parseUpstreamRates({ ...upstreamPayload, rates: { USD: 1 } }, now),
    ).toThrow(/valid USD rate table/);
    expect(() =>
      parseUpstreamRates({ ...upstreamPayload, result: "error" }, now),
    ).toThrow(/does not report success/);
  });

  it("requires USD to equal 1 when provided and fills it in when omitted", () => {
    expect(() =>
      parseUpstreamRates({ ...upstreamPayload, rates: { USD: 2, CNY: 7 } }, now),
    ).toThrow(/valid USD rate table/);
    const parsed = parseUpstreamRates({ ...upstreamPayload, rates: { CNY: 7 } }, now);
    expect(parsed.rates).toEqual({ USD: 1, CNY: 7 });
  });

  it.each(invalidTimestamps)("rejects %s", (_description, updatedAt, nextUpdateAt) => {
    expect(() =>
      parseUpstreamRates({
        ...upstreamPayload,
        time_last_update_unix: updatedAt,
        time_next_update_unix: nextUpdateAt,
      }, now),
    ).toThrow(/valid USD rate table/);
  });

  it.each([
    [946_684_800, 946_684_800],
    [latestAllowedUpdate, latestAllowedUpdate + 30 * dayInSeconds],
  ])("accepts timestamp boundaries %s and %s", (updatedAt, nextUpdateAt) => {
    const parsed = parseUpstreamRates({
      ...upstreamPayload,
      time_last_update_unix: updatedAt,
      time_next_update_unix: nextUpdateAt,
    }, now);

    expect(parsed).toMatchObject({ sourceUpdatedAt: updatedAt, sourceNextUpdateAt: nextUpdateAt });
  });
});

describe("parseSymbolsParam", () => {
  it("normalizes, deduplicates and sorts codes, omitting USD", () => {
    expect(parseSymbolsParam(" jpy , cNy, JPY, usd ")).toEqual(["CNY", "JPY"]);
    expect(parseSymbolsParam("USD, usd")).toEqual([]);
  });

  it("allows six distinct non-USD codes plus USD", () => {
    expect(parseSymbolsParam("USD,CNY,EUR,JPY,GBP,AUD,CAD,CNY")).toEqual(["AUD", "CAD", "CNY", "EUR", "GBP", "JPY"]);
    expect(parseSymbolsParam("USD,CNY,EUR,JPY,GBP,AUD,CAD,CHF")).toBeNull();
  });

  it.each([null, "", " ", ",CNY", "CNY,", "US", "US1", "YUAN", "C N Y"])("rejects %s", (value) => {
    expect(parseSymbolsParam(value)).toBeNull();
  });
});

describe("selectRates", () => {
  const table = cachedRateTable(now).rates;

  it("returns USD and the requested available rates, listing unknown symbols", () => {
    expect(selectRates(table, ["CNY", "JPY", "ZZZ"])).toEqual({
      rates: { USD: 1, CNY: 7 },
      missing: ["JPY", "ZZZ"],
    });
    expect(table).toEqual({ USD: 1, CNY: 7, EUR: 0.8 });
  });

  it("supports a USD-only request", () => {
    expect(selectRates(table, [])).toEqual({ rates: { USD: 1 }, missing: [] });
    expect(selectRates({ CNY: 7 }, ["USD"])).toEqual({ rates: { USD: 1 }, missing: [] });
  });
});

describe("isSameOriginRequest", () => {
  const pageOrigin = "https://calculator.example";
  const origins = [undefined, pageOrigin, "https://other.calculator.example", "http://calculator.example", "null"];

  it.each([undefined, "same-origin", "same-site", "cross-site", "none"].flatMap((site) =>
    origins.map((origin) => [site, origin, site === "same-origin" && (origin === undefined || origin === pageOrigin)] as const),
  ))("checks Sec-Fetch-Site %s and Origin %s", (site, origin, allowed) => {
    const headers = new Headers();
    if (site !== undefined) headers.set("Sec-Fetch-Site", site);
    if (origin !== undefined) headers.set("Origin", origin);
    expect(isSameOriginRequest(new Request(`${pageOrigin}/api/rates?symbols=CNY`, { headers }))).toBe(allowed);
  });

  it.each([
    [undefined, `${pageOrigin}/calculator`, undefined, true],
    [undefined, `${pageOrigin}/calculator`, pageOrigin, true],
    [undefined, `${pageOrigin}/calculator`, "null", false],
    [undefined, "https://elsewhere.example/", undefined, false],
    [undefined, "invalid", undefined, false],
    ["same-site", `${pageOrigin}/calculator`, undefined, false],
    ["", `${pageOrigin}/calculator`, undefined, false],
    ["same-origin", "https://elsewhere.example/", undefined, true],
  ] as const)("checks fallback with Sec-Fetch-Site %s, Referer %s, Origin %s", (site, referer, origin, allowed) => {
    const headers = new Headers({ Referer: referer });
    if (site !== undefined) headers.set("Sec-Fetch-Site", site);
    if (origin !== undefined) headers.set("Origin", origin);
    expect(isSameOriginRequest(new Request(`${pageOrigin}/api/currencies`, { headers }))).toBe(allowed);
  });
});

describe("rateResponseHeaders", () => {
  it.each([
    ["miss", 3_600, "private, max-age=300"],
    ["hit", 100, "private, max-age=100"],
    ["hit", 100.9, "private, max-age=100"],
    ["hit", 0.9, "private, no-cache"],
    ["hit", 0, "private, no-cache"],
    ["miss", -1, "private, no-cache"],
    ["stale", 3_600, "no-store"],
  ] as const)("uses %s with %s seconds of freshness remaining", (cacheStatus, seconds, header) => {
    const cachedAt = now - RATE_FRESHNESS_MS + seconds * 1_000;
    const result = { ...cachedRateTable(cachedAt), cacheStatus };

    const headers = new Headers(rateResponseHeaders(result, now));
    expect(headers.get("Cache-Control")).toBe(header);
    expect(headers.get("Vary")).toBe("Sec-Fetch-Site, Origin, Referer");
  });
});

describe("getExchangeRates", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns a KV hit one millisecond before it expires", async () => {
    const cache = new MemoryRateCache();
    cache.value = cachedRateTable(now - RATE_FRESHNESS_MS + 1);
    const fetcher = jsonFetcher(upstreamPayload);

    const result = await getExchangeRates(cache, { now, fetcher });

    expect(result.cacheStatus).toBe("hit");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refreshes a KV entry at exactly one hour", async () => {
    const cache = new MemoryRateCache();
    cache.value = cachedRateTable(now - RATE_FRESHNESS_MS);
    const fetcher = jsonFetcher(upstreamPayload);

    await expect(getExchangeRates(cache, { now, fetcher })).resolves.toMatchObject({
      cacheStatus: "miss",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("returns a canonical KV entry with missing USD filled in and invalid fields removed", async () => {
    const cache = new MemoryRateCache();
    const stored = cachedRateTable(now);
    cache.value = {
      ...stored,
      rates: { CNY: 7, EUR: 0.8, INVALID: 8, JPY: -1, GBP: Infinity, AUD: "1" },
      junk: "discard",
    };
    const fetcher = jsonFetcher(upstreamPayload);

    await expect(getExchangeRates(cache, { now, fetcher })).resolves.toEqual({
      ...stored,
      cacheStatus: "hit",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refreshes a KV entry when its USD rate is not 1", async () => {
    const cache = new MemoryRateCache();
    cache.value = { ...cachedRateTable(now), rates: { USD: 2, CNY: 7 } };
    const fetcher = jsonFetcher(upstreamPayload);

    await expect(getExchangeRates(cache, { now, fetcher })).resolves.toMatchObject({
      cacheStatus: "miss",
      rates: { USD: 1, CNY: 7.1 },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(invalidTimestamps)("refreshes a KV entry with %s", async (_description, updatedAt, nextUpdateAt) => {
    const cache = new MemoryRateCache();
    cache.value = {
      ...cachedRateTable(now),
      sourceUpdatedAt: updatedAt,
      sourceNextUpdateAt: nextUpdateAt,
    };
    const fetcher = jsonFetcher(upstreamPayload);

    await expect(getExchangeRates(cache, { now, fetcher })).resolves.toMatchObject({
      cacheStatus: "miss",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([946_684_800_000 - 1, now + 5 * 60_000 + 1])(
    "does not use KV cached at %s as fallback",
    async (cachedAt) => {
      const cache = new MemoryRateCache();
      cache.value = cachedRateTable(cachedAt);

      await expect(getExchangeRates(cache, {
        now,
        fetcher: jsonFetcher({ error: true }, 503),
      })).rejects.toThrow("currently unavailable");
    },
  );

  it("attempts a refresh before using a KV entry five minutes in the future as fallback", async () => {
    const cache = new MemoryRateCache();
    cache.value = cachedRateTable(now + 5 * 60_000);
    const fetcher = jsonFetcher({ error: true }, 503);

    await expect(getExchangeRates(cache, { now, fetcher })).resolves.toMatchObject({
      cacheStatus: "stale",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("refreshes and stores only valid rates from an otherwise valid table", async () => {
    const cache = new MemoryRateCache();

    const result = await getExchangeRates(cache, {
      now,
      fetcher: jsonFetcher(upstreamPayload),
    });

    expect(result.cacheStatus).toBe("miss");
    expect(result.rates).toEqual({ USD: 1, CNY: 7.1, EUR: 0.9 });
    expect(cache.value).toEqual({
      ...cachedRateTable(now),
      rates: { USD: 1, CNY: 7.1, EUR: 0.9 },
    });
    expect(cache.putCalls[0]).toMatchObject({
      key: RATE_CACHE_KEY,
      expirationTtl: RATE_RETENTION_SECONDS,
    });
  });

  it("uses stale data one millisecond before the retention window ends", async () => {
    const cache = new MemoryRateCache();
    cache.value = cachedRateTable(now - RATE_RETENTION_SECONDS * 1_000 + 1);

    const result = await getExchangeRates(cache, {
      now,
      fetcher: jsonFetcher({ error: true }, 503),
    });

    expect(result.cacheStatus).toBe("stale");
    expect(result.rates.CNY).toBe(7);
  });

  it("fails when the upstream fails and cached data is exactly 48 hours old", async () => {
    const cache = new MemoryRateCache();
    cache.value = cachedRateTable(now - RATE_RETENTION_SECONDS * 1_000);

    await expect(
      getExchangeRates(cache, {
        now,
        fetcher: jsonFetcher({ error: true }, 503),
      }),
    ).rejects.toThrow("currently unavailable");
  });

  it("refreshes each simultaneous miss independently", async () => {
    const cache = new MemoryRateCache();
    const fetcher = jsonFetcher(upstreamPayload);

    const results = await Promise.all([
      getExchangeRates(cache, { now, fetcher }),
      getExchangeRates(cache, { now, fetcher }),
    ]);

    expect(results.map((result) => result.cacheStatus)).toEqual(["miss", "miss"]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(cache.putCalls).toHaveLength(2);
  });

  it("uses each caller's cached data when simultaneous refreshes return invalid JSON", async () => {
    const cacheWithFallback = new MemoryRateCache();
    cacheWithFallback.value = cachedRateTable(now - RATE_FRESHNESS_MS);
    const emptyCache = new MemoryRateCache();
    const fetcher = vi.fn(async () => new Response("not JSON"));

    const results = await Promise.allSettled([
      getExchangeRates(cacheWithFallback, { now, fetcher }),
      getExchangeRates(emptyCache, { now, fetcher }),
    ]);

    expect(results).toMatchObject([
      { status: "fulfilled", value: { cacheStatus: "stale", rates: { CNY: 7 } } },
      {
        status: "rejected",
        reason: {
          message: "Exchange rates are currently unavailable.",
          cause: expect.any(SyntaxError),
        },
      },
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(cacheWithFallback.putCalls).toHaveLength(0);
    expect(emptyCache.putCalls).toHaveLength(0);

    await expect(getExchangeRates(emptyCache, { now, fetcher: jsonFetcher(upstreamPayload) }))
      .resolves.toMatchObject({ cacheStatus: "miss" });
  });

  it("refreshes when the KV read fails", async () => {
    const cache = new MemoryRateCache();
    vi.spyOn(cache, "get").mockRejectedValueOnce(new Error("KV read failed"));
    const fetcher = jsonFetcher(upstreamPayload);

    await expect(getExchangeRates(cache, { now, fetcher })).resolves.toMatchObject({
      cacheStatus: "miss",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.putCalls).toHaveLength(1);
  });

  it("returns the fresh response when the KV write fails", async () => {
    const cache = new MemoryRateCache();
    vi.spyOn(cache, "put").mockRejectedValueOnce(new Error("KV write failed"));

    await expect(getExchangeRates(cache, { now, fetcher: jsonFetcher(upstreamPayload) }))
      .resolves.toMatchObject({ cacheStatus: "miss", rates: { CNY: 7.1 } });
    expect(cache.value).toBeNull();
  });

  it("rejects an oversized Content-Length before reading the upstream body", async () => {
    const cache = new MemoryRateCache();
    const cancel = vi.fn();
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      controller.close();
    });
    const stream = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 });
    const response = new Response(stream, {
      headers: { "Content-Length": "1000001" },
    });

    await expect(getExchangeRates(cache, { now, fetcher: async () => response }))
      .rejects.toMatchObject({ cause: { message: "The upstream response is too large." } });
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(cache.putCalls).toHaveLength(0);
  });

  it("cancels an oversized stream as soon as it crosses the limit without Content-Length", async () => {
    const cache = new MemoryRateCache();
    const cancel = vi.fn();
    const chunk = new Uint8Array(250_000);
    let chunksRead = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
        chunksRead += 1;
        if (chunksRead === 20) {
          controller.close();
        }
      },
      cancel,
    }, { highWaterMark: 0 });

    await expect(getExchangeRates(cache, { now, fetcher: async () => new Response(stream) }))
      .rejects.toMatchObject({ cause: { message: "The upstream response is too large." } });
    expect(cancel).toHaveBeenCalledOnce();
    expect(chunksRead).toBe(5);
    expect(cache.putCalls).toHaveLength(0);
  });

  it("accepts multibyte JSON at 1,000,000 bytes and rejects it at 1,000,001 bytes", async () => {
    const cache = new MemoryRateCache();
    const encoder = new TextEncoder();
    const payload = { ...upstreamPayload, padding: "é".repeat(499_000) };
    const json = JSON.stringify(payload);
    const remainingBytes = 1_000_000 - encoder.encode(json).byteLength;
    const atLimit = json + " ".repeat(remainingBytes);
    const aboveLimit = `${atLimit} `;

    await expect(getExchangeRates(cache, { now, fetcher: async () => new Response(atLimit) }))
      .resolves.toMatchObject({ cacheStatus: "miss" });
    expect(cache.putCalls).toHaveLength(1);

    const emptyCache = new MemoryRateCache();
    await expect(getExchangeRates(emptyCache, { now, fetcher: async () => new Response(aboveLimit) }))
      .rejects.toMatchObject({ cause: { message: "The upstream response is too large." } });
    expect(emptyCache.putCalls).toHaveLength(0);
  });

  it("treats a successful upstream response with no body as invalid", async () => {
    const cache = new MemoryRateCache();

    await expect(getExchangeRates(cache, { now, fetcher: async () => new Response(null) }))
      .rejects.toMatchObject({ cause: { message: "The upstream response has no body." } });
    expect(cache.putCalls).toHaveLength(0);
  });
});
