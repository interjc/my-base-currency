type RefreshOutcome =
  | { status: "hit" | "miss"; cachedAt: number; responseDate: string | null }
  | { status: "stale" | "failed" };

const FRESHNESS_MS = 60 * 60_000;
const MIN_DELAY_MS = 60_000;
const MAX_BACKOFF_MS = 30 * 60_000;
const JITTER_MS = 5_000;

export function planRateRefresh(
  outcome: RefreshOutcome,
  previousFailures: number,
  settledAt: number,
  jitter: number,
): { consecutiveFailures: number; dueAt: number } {
  if (outcome.status === "hit" || outcome.status === "miss") {
    const responseTime = outcome.responseDate ? Date.parse(outcome.responseDate) : NaN;
    const age = Number.isFinite(responseTime)
      ? Math.min(FRESHNESS_MS, Math.max(0, responseTime - outcome.cachedAt))
      : 0;
    const remaining = Math.max(MIN_DELAY_MS, FRESHNESS_MS - age);
    const delay = Math.min(FRESHNESS_MS, remaining + jitter * JITTER_MS);
    return { consecutiveFailures: 0, dueAt: settledAt + delay };
  }

  const consecutiveFailures = previousFailures + 1;
  const backoff = MIN_DELAY_MS * 2 ** previousFailures;
  // Preserve jitter at the cap so tabs recovering together also spread out their retries.
  const delay = Math.min(backoff, MAX_BACKOFF_MS - JITTER_MS) + jitter * JITTER_MS;
  return { consecutiveFailures, dueAt: settledAt + delay };
}
