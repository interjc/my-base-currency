import { describe, expect, it, vi } from "vitest";

import { planRateRefresh } from "./rate-refresh";

const cachedAt = 1_800_000_000_000;
const settledAt = 1_000;
const minute = 60_000;
const hour = 60 * minute;

describe("planRateRefresh", () => {
  it.each([cachedAt - 24 * hour, cachedAt + 24 * hour])(
    "uses the server Date and monotonic receipt time when the device clock reads %s",
    (deviceTime) => {
      const deviceClock = vi.spyOn(Date, "now").mockReturnValue(deviceTime);
      try {
        expect(planRateRefresh({
          status: "hit", cachedAt, responseDate: new Date(cachedAt + 15 * minute).toUTCString(),
        }, 0, settledAt, 0)).toEqual({ consecutiveFailures: 0, dueAt: settledAt + 45 * minute });
      } finally {
        deviceClock.mockRestore();
      }
    },
  );

  it.each([null, "invalid", new Date(cachedAt - minute).toUTCString()])(
    "treats a missing, malformed, or earlier Date header as zero age (%s)",
    (responseDate) => {
      expect(planRateRefresh({ status: "hit", cachedAt, responseDate }, 0, settledAt, 0.5).dueAt)
        .toBe(settledAt + hour);
    },
  );

  it("waits at least a minute after a hit or miss with an old server date", () => {
    const responseDate = new Date(cachedAt + 2 * hour).toUTCString();
    expect(planRateRefresh({ status: "miss", cachedAt, responseDate }, 0, settledAt, 0.5).dueAt)
      .toBe(settledAt + minute + 2_500);
  });

  it("backs off exponentially across stale responses and background failures and caps the delay", () => {
    let consecutiveFailures = 0;
    for (const [index, delay] of [minute, 2 * minute, 4 * minute, 8 * minute, 16 * minute, 30 * minute - 5_000].entries()) {
      const plan = planRateRefresh({ status: index % 2 === 0 ? "stale" : "failed" }, consecutiveFailures, settledAt, 0);
      expect(plan.dueAt).toBe(settledAt + delay);
      expect(plan.consecutiveFailures).toBe(++consecutiveFailures);
    }
    expect(planRateRefresh({ status: "stale" }, 10, settledAt, 1).dueAt).toBe(settledAt + 30 * minute);
  });

  it.each(["hit", "miss"] as const)("resets the backoff after a fresh %s", (status) => {
    const fresh = planRateRefresh({ status, cachedAt, responseDate: null }, 8, settledAt, 0);
    expect(fresh.consecutiveFailures).toBe(0);
    expect(planRateRefresh({ status: "stale" }, fresh.consecutiveFailures, settledAt, 0).dueAt)
      .toBe(settledAt + minute);
  });
});
