import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";

import { getExchangeRates, rateCacheControl } from "../../lib/server/rates";

export const GET = (async () => {
  try {
    const result = await getExchangeRates(env.EXCHANGE_RATES);

    return Response.json(result, {
      headers: {
        "Cache-Control": rateCacheControl(result, Date.now()),
        "Content-Type": "application/json; charset=utf-8",
      },
    });
  } catch (error) {
    console.error("Unable to serve exchange rates.", error);

    return Response.json(
      {
        error: "rates_unavailable",
        message: "Exchange rates are temporarily unavailable.",
      },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "application/json; charset=utf-8",
        },
      },
    );
  }
}) satisfies APIRoute;
