import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";

import { MAX_RATE_SYMBOLS } from "../../lib/rate-symbols";
import {
  getExchangeRates,
  isSameOriginRequest,
  parseSymbolsParam,
  rateErrorResponse,
  rateResponseHeaders,
  ratesUnavailableResponse,
  selectRates,
} from "../../lib/server/rates";

export const GET = (async ({ request, url }) => {
  if (!isSameOriginRequest(request)) return rateErrorResponse(403, "forbidden");

  const symbols = parseSymbolsParam(url.searchParams.get("symbols"));
  if (!symbols) {
    return rateErrorResponse(
      400,
      "invalid_symbols",
      `Provide a comma-separated list of three-letter currency codes with at most ${MAX_RATE_SYMBOLS} distinct codes besides USD.`,
    );
  }

  try {
    const result = await getExchangeRates(env.EXCHANGE_RATES);
    const { rates, ...metadata } = result;

    return Response.json({ ...metadata, ...selectRates(rates, symbols) }, {
      headers: rateResponseHeaders(result, Date.now()),
    });
  } catch (error) {
    return ratesUnavailableResponse(error);
  }
}) satisfies APIRoute;
