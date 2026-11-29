import type { RateTable } from "../lib/currency";
import { planRateRefresh } from "../lib/rate-refresh";
import { batchRateSymbols, getRateSymbols } from "../lib/rate-symbols";
import { required, type Translator } from "./dom";

interface RateMetadata {
  baseCode: "USD";
  sourceUpdatedAt: number;
  cachedAt: number;
  cacheStatus: "hit" | "miss" | "stale";
}

interface RatesApiResponse extends RateMetadata {
  rates: RateTable;
  missing: string[];
  sourceNextUpdateAt: number;
}

interface CurrenciesApiResponse extends RateMetadata {
  currencies: string[];
}

interface RateClientOptions {
  t: Translator;
  getIntlLocale: () => string;
  getNeededCodes: () => string[];
  onCurrencies: (codes: string[]) => void;
  onRatesChange: () => void;
}

type RatesView = "loading" | "ready" | "error" | "refresh-error";
type RefreshOutcome = Parameters<typeof planRateRefresh>[0];

const REQUEST_TIMEOUT_MS = 10_000;
const CURRENCIES_REFRESH_MS = 60 * 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validTimestamp(timestamp: unknown, multiplier = 1): boolean {
  return typeof timestamp === "number" && timestamp > 0 && Number.isFinite(new Date(timestamp * multiplier).getTime());
}

function hasRateMetadata(value: Record<string, unknown>): value is Record<string, unknown> & RateMetadata {
  return (
    value.baseCode === "USD" &&
    validTimestamp(value.sourceUpdatedAt, 1_000) &&
    validTimestamp(value.cachedAt) &&
    (value.cacheStatus === "hit" || value.cacheStatus === "miss" || value.cacheStatus === "stale")
  );
}

function isRatesApiResponse(value: unknown, symbols: readonly string[]): value is RatesApiResponse {
  if (!isRecord(value) || !hasRateMetadata(value) || !isRecord(value.rates) || !Array.isArray(value.missing)) {
    return false;
  }

  const { rates, missing } = value;
  const expected = new Set(["USD", ...symbols]);
  const returned = [...Object.keys(rates), ...missing];
  return (
    rates.USD === 1 &&
    validTimestamp(value.sourceNextUpdateAt, 1_000) &&
    returned.length === expected.size &&
    returned.every((code) => expected.delete(code)) &&
    Object.values(rates).every((rate) => typeof rate === "number" && Number.isFinite(rate) && rate > 0)
  );
}

function isCurrenciesApiResponse(value: unknown): value is CurrenciesApiResponse {
  return isRecord(value) && hasRateMetadata(value) && Array.isArray(value.currencies) &&
    value.currencies.includes("USD") &&
    value.currencies.every((code) => typeof code === "string" && /^[A-Z]{3}$/.test(code));
}

async function fetchJson(path: string, cache: RequestCache): Promise<{ payload: unknown; date: string | null }> {
  const response = await fetch(path, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache,
  });
  if (!response.ok) throw new Error(`Could not fetch ${path}`);
  return { payload: await response.json(), date: response.headers.get("Date") };
}

export function setupRatesClient({ t, getIntlLocale, getNeededCodes, onCurrencies, onRatesChange }: RateClientOptions) {
  const syncSignal = required<HTMLSpanElement>("#sync-signal");
  const syncStatus = required<HTMLElement>("#sync-status");
  const sourceNoteStatus = required<HTMLElement>("#source-note-status");
  const errorPanel = required<HTMLElement>("#rates-error");
  const retryRatesButton = required<HTMLButtonElement>("#retry-rates");
  const retryRefreshButton = required<HTMLButtonElement>("#retry-refresh");

  const rates = new Map<string, number>();
  let lastRatesPayload: Omit<RatesApiResponse, "rates" | "missing"> | null = null;
  let hasCurrencyList = false;
  let currenciesRequestedAt: number | undefined;
  let ratesView: RatesView = "loading";
  let hasStaleRates = false;
  let settledSymbols: Set<string> | null = null;
  let refreshTimer: number | undefined;
  let refreshPlan: ReturnType<typeof planRateRefresh> | null = null;
  let lastAnnouncedStatus = syncStatus.textContent;

  function renderRateStatus(preserveAnnouncement = false): void {
    const stale = ratesView === "ready" && hasStaleRates;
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
    } else if (ratesView === "loading" || !lastRatesPayload) {
      status = t("syncing");
      sourceNoteStatus.textContent = t("sourceNoteLoading");
    } else {
      const time = new Intl.DateTimeFormat(getIntlLocale(), {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(lastRatesPayload.sourceUpdatedAt * 1_000);
      status = t(stale ? "staleRates" : lastRatesPayload.cacheStatus === "miss" ? "ratesUpdated" : "ratesOk");
      sourceNoteStatus.textContent = t(stale ? "sourceNoteStale" : "sourceNoteReady", { time });
    }
    if (preserveAnnouncement && syncStatus.textContent !== lastAnnouncedStatus) return;
    if (syncStatus.textContent !== status) syncStatus.textContent = status;
    lastAnnouncedStatus = status;
  }

  function isLoading(code: string): boolean {
    return settledSymbols !== null && !settledSymbols.has(code) && !rates.has(code);
  }

  async function loadCurrencies(): Promise<void> {
    currenciesRequestedAt = performance.now();
    try {
      const { payload } = await fetchJson("/api/currencies", hasCurrencyList ? "no-cache" : "default");
      if (!isCurrenciesApiResponse(payload)) throw new Error("Invalid currencies response");
      hasCurrencyList = true;
      onCurrencies(payload.currencies);
    } catch {
      // Keep the existing list when a background catalogue refresh fails.
    }
  }

  async function loadSymbols(symbols: string[], settled: Set<string>): Promise<RefreshOutcome> {
    try {
      const { payload, date } = await fetchJson(
        `/api/rates?symbols=${symbols.join(",")}`,
        lastRatesPayload ? "no-cache" : "default",
      );
      if (!isRatesApiResponse(payload, symbols)) throw new Error("Invalid rates response");

      const { rates: received, missing, ...metadata } = payload;
      lastRatesPayload = metadata;
      for (const [code, rate] of Object.entries(received)) rates.set(code, rate);
      for (const code of missing) rates.delete(code);
      return { status: payload.cacheStatus, cachedAt: payload.cachedAt, responseDate: date };
    } catch {
      return { status: "failed" };
    } finally {
      for (const code of symbols) settled.add(code);
      onRatesChange();
    }
  }

  async function syncRates(mode: "needed" | "refresh" | "retry"): Promise<void> {
    if (settledSymbols) return;
    const codes = mode === "needed"
      ? getRateSymbols(getNeededCodes(), (code) => rates.has(code))
      : getNeededCodes();
    if (codes.length === 0) return;

    const settled = new Set<string>();
    settledSymbols = settled;
    const previousView = ratesView;
    window.clearTimeout(refreshTimer);
    retryRatesButton.disabled = true;
    retryRefreshButton.disabled = true;
    if (!lastRatesPayload || !hasCurrencyList) {
      ratesView = "loading";
      renderRateStatus();
    }
    onRatesChange();

    const shouldLoadCurrencies = mode !== "needed" && (
      currenciesRequestedAt === undefined ||
      performance.now() - currenciesRequestedAt >= CURRENCIES_REFRESH_MS ||
      (mode === "retry" && !hasCurrencyList)
    );

    let outcome: RefreshOutcome = { status: "failed" };
    let sawFailure = false;
    let sawStale = false;
    async function loadBatches(needed: readonly string[]): Promise<void> {
      for (const symbols of batchRateSymbols(needed)) {
        outcome = await loadSymbols(symbols, settled);
        sawFailure ||= outcome.status === "failed";
        sawStale ||= outcome.status === "stale";
      }
    }

    try {
      await Promise.all([loadBatches(codes), shouldLoadCurrencies ? loadCurrencies() : undefined]);
      // Preferences or the catalogue can change while a request is pending.
      // Reconcile the current selection once per symbol in this sync.
      for (;;) {
        const missing = getRateSymbols(getNeededCodes(), (code) => rates.has(code) || settled.has(code));
        if (missing.length === 0) break;
        await loadBatches(missing);
      }

      if (sawFailure || !hasCurrencyList) outcome = { status: "failed" };
      else if (sawStale) outcome = { status: "stale" };

      hasStaleRates = sawStale || (hasStaleRates && (mode === "needed" || outcome.status === "failed"));
      ratesView = outcome.status === "failed"
        ? lastRatesPayload && hasCurrencyList ? "refresh-error" : "error"
        : "ready";
      if (mode === "needed" && previousView === "refresh-error") ratesView = previousView;
      if (lastRatesPayload) {
        const nextPlan = planRateRefresh(
          outcome,
          refreshPlan?.consecutiveFailures ?? 0,
          performance.now(),
          Math.random(),
        );
        // Adding a fresh rate must not postpone a refresh already due for loaded rates.
        if (mode !== "needed" || !refreshPlan || nextPlan.consecutiveFailures > 0 || nextPlan.dueAt < refreshPlan.dueAt) {
          refreshPlan = nextPlan;
        }
      }
    } finally {
      settledSymbols = null;
      retryRatesButton.disabled = false;
      retryRefreshButton.disabled = false;
      renderRateStatus(ratesView === "ready" && !hasStaleRates);
      onRatesChange();
      if (refreshPlan) {
        refreshTimer = window.setTimeout(loadRates, Math.max(0, refreshPlan.dueAt - performance.now()));
      }
    }
  }

  function loadRates(): Promise<void> {
    return syncRates("refresh");
  }

  function retryRates(): void {
    void syncRates("retry");
  }

  retryRatesButton.addEventListener("click", retryRates);
  retryRefreshButton.addEventListener("click", retryRates);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && refreshPlan && performance.now() >= refreshPlan.dueAt) {
      void loadRates();
    }
  });

  return {
    rates: rates as ReadonlyMap<string, number>,
    isLoading,
    loadRates,
    loadNeededRates: () => syncRates("needed"),
    renderRateStatus,
  };
}
