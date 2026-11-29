import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";

import {
  getExchangeRates,
  isSameOriginRequest,
  rateErrorResponse,
  rateResponseHeaders,
  ratesUnavailableResponse,
} from "../../lib/server/rates";

export const GET = (async ({ request }) => {
  if (!isSameOriginRequest(request)) return rateErrorResponse(403, "forbidden");

  try {
    const result = await getExchangeRates(env.EXCHANGE_RATES);
    const { baseCode, rates, sourceUpdatedAt, cachedAt, cacheStatus } = result;

    return Response.json({
      baseCode,
      currencies: Object.keys(rates).sort(),
      sourceUpdatedAt,
      cachedAt,
      cacheStatus,
    }, {
      headers: rateResponseHeaders(result, Date.now()),
    });
  } catch (error) {
    return ratesUnavailableResponse(error);
  }
}) satisfies APIRoute;
