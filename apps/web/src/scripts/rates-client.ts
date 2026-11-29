import type { RateTable } from "../lib/currency";
import { planRateRefresh } from "../lib/rate-refresh";
import { required, type Translator } from "./dom";

interface RatesApiResponse {
  baseCode: "USD";
  rates: RateTable;
  sourceUpdatedAt: number;
  sourceNextUpdateAt: number;
  cachedAt: number;
  cacheStatus: "hit" | "miss" | "stale";
}

type RatesView = "loading" | "ready" | "error" | "refresh-error";

const RATE_TIMEOUT_MS = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRatesApiResponse(value: unknown): value is RatesApiResponse {
  if (!isRecord(value) || !isRecord(value.rates)) {
    return false;
  }

  const validTimestamp = (timestamp: unknown, multiplier = 1) =>
    typeof timestamp === "number" && timestamp > 0 && Number.isFinite(new Date(timestamp * multiplier).getTime());
  return (
    value.baseCode === "USD" &&
    value.rates.USD === 1 &&
    typeof value.rates.CNY === "number" &&
    value.rates.CNY > 0 &&
    Object.entries(value.rates).every(([code, rate]) =>
      /^[A-Z]{3}$/.test(code) && typeof rate === "number" && Number.isFinite(rate) && rate > 0,
    ) &&
    validTimestamp(value.sourceUpdatedAt, 1_000) &&
    validTimestamp(value.sourceNextUpdateAt, 1_000) &&
    validTimestamp(value.cachedAt) &&
    (value.cacheStatus === "hit" || value.cacheStatus === "miss" || value.cacheStatus === "stale")
  );
}

export function setupRatesClient(
  t: Translator,
  getIntlLocale: () => string,
  onRates: (rates: RateTable) => void,
) {
  const syncSignal = required<HTMLSpanElement>("#sync-signal");
  const syncStatus = required<HTMLElement>("#sync-status");
  const sourceNoteStatus = required<HTMLElement>("#source-note-status");
  const errorPanel = required<HTMLElement>("#rates-error");
  const retryRatesButton = required<HTMLButtonElement>("#retry-rates");
  const retryRefreshButton = required<HTMLButtonElement>("#retry-refresh");

  let lastRatesPayload: RatesApiResponse | null = null;
  let ratesView: RatesView = "loading";
  let ratesInFlight = false;
  let refreshTimer: number | undefined;
  let refreshPlan: ReturnType<typeof planRateRefresh> | null = null;

  function renderRateStatus(): void {
    const stale = lastRatesPayload?.cacheStatus === "stale";
    syncSignal.classList.toggle("is-loading", ratesView === "loading");
    syncSignal.classList.toggle("is-warning", stale || ratesView === "error" || ratesView === "refresh-error");
    errorPanel.hidden = ratesView !== "error";
    retryRefreshButton.hidden = ratesView !== "refresh-error" && !stale;

    let status: string;
    if (ratesView === "refresh-error") {
      status = t("ratesRefreshFailed");
      sourceNoteStatus.textContent = ` · ${status}`;
    } else if (ratesView === "error") {
      status = t("syncFailed");
      sourceNoteStatus.textContent = t("sourceNoteError");
    } else if (lastRatesPayload) {
      const time = new Intl.DateTimeFormat(getIntlLocale(), {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(lastRatesPayload.sourceUpdatedAt * 1_000);
      status = t(stale ? "staleRates" : lastRatesPayload.cacheStatus === "miss" ? "ratesUpdated" : "ratesOk");
      sourceNoteStatus.textContent = t(stale ? "sourceNoteStale" : "sourceNoteReady", { time });
    } else {
      status = t("syncing");
      sourceNoteStatus.textContent = t("sourceNoteLoading");
    }
    if (syncStatus.textContent !== status) syncStatus.textContent = status;
  }

  async function loadRates(): Promise<void> {
    if (ratesInFlight) return;
    ratesInFlight = true;
    window.clearTimeout(refreshTimer);
    if (!lastRatesPayload) {
      ratesView = "loading";
      renderRateStatus();
    }
    retryRatesButton.disabled = true;
    retryRefreshButton.disabled = true;

    try {
      const response = await fetch("/api/rates", {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(RATE_TIMEOUT_MS),
        cache: lastRatesPayload ? "no-cache" : "default",
      });
      if (!response.ok) throw new Error("Could not fetch rates");
      const payload: unknown = await response.json();
      if (!isRatesApiResponse(payload)) {
        throw new Error("Invalid rates response");
      }

      refreshPlan = planRateRefresh(
        { status: payload.cacheStatus, cachedAt: payload.cachedAt, responseDate: response.headers.get("Date") },
        refreshPlan?.consecutiveFailures ?? 0,
        performance.now(),
        Math.random(),
      );
      lastRatesPayload = payload;
      ratesView = "ready";
      onRates(payload.rates);
    } catch {
      ratesView = lastRatesPayload ? "refresh-error" : "error";
      if (lastRatesPayload) {
        refreshPlan = planRateRefresh(
          { status: "failed" },
          refreshPlan?.consecutiveFailures ?? 0,
          performance.now(),
          Math.random(),
        );
      }
    } finally {
      ratesInFlight = false;
      retryRatesButton.disabled = false;
      retryRefreshButton.disabled = false;
      renderRateStatus();
      if (refreshPlan) {
        refreshTimer = window.setTimeout(loadRates, Math.max(0, refreshPlan.dueAt - performance.now()));
      }
    }
  }

  retryRatesButton.addEventListener("click", loadRates);
  retryRefreshButton.addEventListener("click", loadRates);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && refreshPlan && performance.now() >= refreshPlan.dueAt) {
      void loadRates();
    }
  });

  return { loadRates, renderRateStatus };
}
