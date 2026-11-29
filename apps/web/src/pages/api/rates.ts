import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";

import { handleRatesRequest } from "../../lib/server/rate-api";

export const ALL = (({ request }) => handleRatesRequest(request, {
  cache: env.EXCHANGE_RATES,
  limiter: env.API_RATE_LIMITER,
})) satisfies APIRoute;
