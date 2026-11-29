import { describe, expect, it, vi } from "vitest";

import { handleCurrenciesRequest, handleRatesRequest } from "./rate-api";
import type { CachedRateTable } from "./rates";

const origin = "https://calculator.example";
const sameOrigin = { "Sec-Fetch-Site": "same-origin" };
const now = 1_800_000_000_000;
const table: CachedRateTable = {
  baseCode: "USD",
  rates: { USD: 1, JPY: 150, CNY: 7, EUR: 0.9 },
  cachedAt: now,
  sourceUpdatedAt: now / 1_000,
  sourceNextUpdateAt: now / 1_000 + 3_600,
};

function createOptions() {
  return {
    cache: { get: vi.fn().mockResolvedValue(table), put: vi.fn() },
    limiter: { limit: vi.fn().mockResolvedValue({ success: true }) },
    now,
  };
}

describe.each([
  { path: "/api/rates?symbols=CNY", handle: handleRatesRequest },
  { path: "/api/currencies", handle: handleCurrenciesRequest },
])("$path", ({ path, handle }) => {
  it.each([
    {},
    { "Sec-Fetch-Site": "same-site", Referer: `${origin}/` },
    { "Sec-Fetch-Site": "cross-site", Referer: `${origin}/` },
    { "Sec-Fetch-Site": "none" },
    { "Sec-Fetch-Site": "", Referer: `${origin}/` },
    { ...sameOrigin, Origin: "https://elsewhere.example" },
    { ...sameOrigin, Origin: "null" },
    { Referer: "https://elsewhere.example/" },
    { Referer: "invalid" },
    { Referer: `${origin}/`, Origin: "null" },
  ])("rejects headers %j before checking the limiter or KV", async (headers) => {
    const options = createOptions();
    const response = await handle(new Request(origin + path, { headers: headers as HeadersInit }), options);
    expect(response.status).toBe(403);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(options.limiter.limit).not.toHaveBeenCalled();
    expect(options.cache.get).not.toHaveBeenCalled();
  });

  it.each(["HEAD", "OPTIONS", "POST"])("rejects %s explicitly", async (method) => {
    const response = await handle(new Request(origin + path, { method, headers: sameOrigin }), createOptions());
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns 429 with Retry-After when the shared limiter denies the client", async () => {
    const options = createOptions();
    options.limiter.limit.mockResolvedValue({ success: false });
    const headers = { ...sameOrigin, "CF-Connecting-IP": "192.0.2.15" };
    const response = await handle(new Request(origin + path, { headers }), options);
    expect(response.status).toBe(429);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(await response.json()).toEqual({ error: "rate_limited" });
    expect(options.limiter.limit).toHaveBeenCalledWith({ key: "192.0.2.15" });
    expect(options.cache.get).not.toHaveBeenCalled();
  });

  it("allows the request when the limiter itself fails", async () => {
    const options = createOptions();
    options.limiter.limit.mockRejectedValue(new Error("limiter down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await handle(new Request(origin + path, { headers: sameOrigin }), options);
    expect(response.status).toBe(200);
  });

  it("accepts a same-origin referrer with no Fetch Metadata", async () => {
    const options = createOptions();
    const response = await handle(new Request(origin + path, { headers: { Referer: `${origin}/` } }), options);
    expect(response.status).toBe(200);
    expect(options.limiter.limit).toHaveBeenCalledWith({ key: "unknown" });
  });
});

it.each(["", "?symbols=", "?symbols=CNY,us1", "?symbols=CNY,EUR,JPY,GBP,AUD,CAD,CHF"])(
  "rejects invalid symbols %s with no-store",
  async (query) => {
    const options = createOptions();
    const request = new Request(`${origin}/api/rates${query}`, { headers: sameOrigin });
    const response = await handleRatesRequest(request, options);
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "invalid_symbols", message: expect.any(String) });
    expect(options.cache.get).not.toHaveBeenCalled();
  },
);

it("returns only the requested rates with private caching and all origin headers in Vary", async () => {
  const request = new Request(`${origin}/api/rates?symbols=jpy,CNY,ZZZ`, { headers: sameOrigin });
  const response = await handleRatesRequest(request, createOptions());
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, max-age=300");
  expect(response.headers.get("Vary")).toBe("Sec-Fetch-Site, Origin, Referer");
  expect(await response.json()).toEqual({
    ...table,
    rates: { USD: 1, CNY: 7, JPY: 150 },
    missing: ["ZZZ"],
    cacheStatus: "hit",
  });
});

it("returns sorted currency codes without rate data", async () => {
  const request = new Request(`${origin}/api/currencies`, { headers: sameOrigin });
  const response = await handleCurrenciesRequest(request, createOptions());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    baseCode: "USD",
    currencies: ["CNY", "EUR", "JPY", "USD"],
    sourceUpdatedAt: table.sourceUpdatedAt,
    cachedAt: now,
    cacheStatus: "hit",
  });
});

it("allows requests when the binding is absent and logs once across endpoints", async () => {
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const options = { ...createOptions(), limiter: undefined };
  try {
    const rates = new Request(`${origin}/api/rates?symbols=USD`, { headers: sameOrigin });
    const currencies = new Request(`${origin}/api/currencies`, { headers: sameOrigin });
    expect((await handleRatesRequest(rates, options)).status).toBe(200);
    expect((await handleCurrenciesRequest(currencies, options)).status).toBe(200);
    expect(warning).toHaveBeenCalledOnce();
  } finally {
    warning.mockRestore();
  }
});
