import { MAX_RATE_SYMBOLS } from "../rate-symbols";
import {
  getExchangeRates,
  isSameOriginRequest,
  parseSymbolsParam,
  rateResponseHeaders,
  selectRates,
  type ExchangeRateResult,
  type RateCache,
} from "./rates";

interface RateApiOptions {
  cache: RateCache;
  limiter?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  now?: number;
  fetcher?: typeof fetch;
}

let warnedAboutMissingLimiter = false;

function errorResponse(
  status: number,
  body: { error: string; message?: string },
  headers?: HeadersInit,
): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Cache-Control", "no-store");
  return Response.json(body, { status, headers: responseHeaders });
}

async function handleRequest(
  request: Request,
  options: RateApiOptions,
  prepareBody: () => Response | ((result: ExchangeRateResult) => object),
): Promise<Response> {
  if (request.method !== "GET") {
    return errorResponse(405, { error: "method_not_allowed" }, { Allow: "GET" });
  }
  if (!isSameOriginRequest(request)) return errorResponse(403, { error: "forbidden" });

  try {
    if (options.limiter) {
      let allowed = true;
      try {
        const key = request.headers.get("CF-Connecting-IP") || "unknown";
        allowed = (await options.limiter.limit({ key })).success;
      } catch (error) {
        // Fail open: the limiter is a deterrent, not a correctness guard.
        console.error("Rate limiter unavailable; allowing the request.", error);
      }
      if (!allowed) return errorResponse(429, { error: "rate_limited" }, { "Retry-After": "60" });
    } else if (!warnedAboutMissingLimiter) {
      warnedAboutMissingLimiter = true;
      console.warn("API_RATE_LIMITER binding is missing.");
    }

    const body = prepareBody();
    if (body instanceof Response) return body;

    const result = await getExchangeRates(options.cache, options);
    return Response.json(body(result), { headers: rateResponseHeaders(result, options.now ?? Date.now()) });
  } catch (error) {
    console.error("Unable to serve exchange rates.", error);
    return errorResponse(503, {
      error: "rates_unavailable",
      message: "Exchange rates are temporarily unavailable.",
    });
  }
}

export function handleRatesRequest(request: Request, options: RateApiOptions): Promise<Response> {
  return handleRequest(request, options, () => {
    const symbols = parseSymbolsParam(new URL(request.url).searchParams.get("symbols"));
    if (!symbols) {
      return errorResponse(400, {
        error: "invalid_symbols",
        message: `Provide a comma-separated list of three-letter currency codes with at most ${MAX_RATE_SYMBOLS} distinct codes besides USD.`,
      });
    }

    return ({ rates, ...metadata }) => ({ ...metadata, ...selectRates(rates, symbols) });
  });
}

export function handleCurrenciesRequest(request: Request, options: RateApiOptions): Promise<Response> {
  return handleRequest(request, options, () => ({ baseCode, rates, sourceUpdatedAt, cachedAt, cacheStatus }) => ({
    baseCode,
    currencies: Object.keys(rates).sort(),
    sourceUpdatedAt,
    cachedAt,
    cacheStatus,
  }));
}
