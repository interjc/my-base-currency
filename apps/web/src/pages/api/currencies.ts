import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";

import { handleCurrenciesRequest } from "../../lib/server/rate-api";

export const ALL = (({ request }) => handleCurrenciesRequest(request, {
  cache: env.EXCHANGE_RATES,
  limiter: env.API_RATE_LIMITER,
})) satisfies APIRoute;
