import { convertAmount, MAX_TARGET_CURRENCIES, moveCurrencyToFront, type ParsedAmount, type RateTable } from "../lib/currency";
import { formatAmount, formatInputAmount, formatUnitRate } from "../lib/format";
import { required, type Translator } from "./dom";

interface ResultState {
  rateTable: RateTable;
  isRateLoading: (code: string) => boolean;
  isRateFailed: (code: string) => boolean;
  currentInputCurrency: string;
  targets: string[];
  implicit: boolean;
}

interface ResultOptions {
  addTargetButton: HTMLButtonElement;
  t: Translator;
  getIntlLocale: () => string;
  currencyName: (code: string) => string;
  getState: () => ResultState | null;
  readAmount: () => ParsedAmount;
  onTargetsChange: (targets: string[]) => void;
}

function iconSvg(pathData: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("fill", "currentColor");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
}

function trashIcon(): SVGSVGElement {
  return iconSvg(
    "M9 3h6l1 2h5v2H3V5h5l1-2zm1 6h2v9h-2V9zm4 0h2v9h-2V9zM8 9h2v9H8V9zm-1 12h10l1-12H6l1 12z",
  );
}

function pinIcon(): SVGSVGElement {
  return iconSvg("M3 2h18v3H3V2zm9 5 6 6h-4v9h-4v-9H6l6-6z");
}

export function setupResults({
  addTargetButton,
  t,
  getIntlLocale,
  currencyName,
  getState,
  readAmount,
  onTargetsChange,
}: ResultOptions) {
  const resultList = required<HTMLUListElement>("#result-list");
  const resultAnnouncer = required<HTMLParagraphElement>("#result-announcer");

  let resultAnnouncementTimer: number | undefined;

  function removeTarget(code: string): void {
    const current = getState()?.targets ?? [];
    const index = current.indexOf(code);
    const next = current.filter((item) => item !== code);
    onTargetsChange(next);
    renderResults();
    const neighbor = next[index] ?? next[index - 1];
    const button = neighbor && resultList.querySelector<HTMLButtonElement>(`[data-remove-currency="${neighbor}"]`);
    (button || addTargetButton).focus();
  }

  function pinTarget(code: string): void {
    const targets = getState()?.targets ?? [];
    onTargetsChange(moveCurrencyToFront(targets, code));
    renderResults();
    focusResultPin(code);
  }

  function focusResultPin(code: string): void {
    resultList.querySelector<HTMLButtonElement>(`[data-pin-currency="${code}"]`)?.focus();
  }

  function renderResults(): void {
    const state = getState();
    if (!state) return;

    const { rateTable, isRateLoading, isRateFailed, currentInputCurrency, targets, implicit } = state;
    const amount = readAmount();
    const intlLocale = getIntlLocale();
    const active = document.activeElement;
    const focusedButton = active instanceof HTMLButtonElement && resultList.contains(active) ? active : null;
    const fragment = document.createDocumentFragment();

    targets.forEach((code, index) => {
      const converted = amount.ok ? convertAmount(amount.amount, currentInputCurrency, code, rateTable) : null;
      const item = document.createElement("li");
      item.className = `result-card tone-${(index % 5) + 1}`;
      item.dataset.currency = code;
      const loading = isRateLoading(currentInputCurrency) || isRateLoading(code);
      const failed = isRateFailed(currentInputCurrency) || isRateFailed(code);
      item.classList.toggle("is-loading", loading);
      if (loading) item.setAttribute("aria-busy", "true");

      const codeElement = document.createElement("span");
      codeElement.className = "result-code";
      const isoElement = document.createElement("span");
      isoElement.className = "result-iso";
      isoElement.textContent = code;
      const nameElement = document.createElement("span");
      nameElement.className = "result-name";
      nameElement.textContent = currencyName(code);
      codeElement.append(isoElement, " ", nameElement);

      const valueElement = document.createElement("strong");
      valueElement.className = "result-value";
      valueElement.dataset.resultValue = "";
      valueElement.dataset.rawValue = converted === null ? "" : String(converted);
      valueElement.textContent = converted === null ? "—" : formatAmount(converted, code, intlLocale);

      const rateElement = document.createElement("small");
      const oneUnit = convertAmount(1, currentInputCurrency, code, rateTable);
      rateElement.textContent = loading
        ? t("waitingRates")
        : oneUnit === null
          ? t(failed ? "rateLoadFailed" : "rateUnavailable")
          : formatUnitRate(oneUnit, currentInputCurrency, code, intlLocale);
      item.append(codeElement, valueElement, rateElement);
      fragment.append(item);

      if (implicit) {
        item.dataset.default = "true";
        return;
      }

      const actions = document.createElement("div");
      actions.className = "result-actions";

      const pinButton = document.createElement("button");
      pinButton.className = index === 0 ? "result-pin is-pinned" : "result-pin";
      pinButton.type = "button";
      pinButton.dataset.pinCurrency = code;
      pinButton.setAttribute("aria-label", t("pinCurrency", { currency: code }));
      pinButton.setAttribute("aria-pressed", index === 0 ? "true" : "false");
      pinButton.append(pinIcon());

      const removeButton = document.createElement("button");
      removeButton.className = "result-remove";
      removeButton.type = "button";
      removeButton.dataset.removeCurrency = code;
      removeButton.setAttribute("aria-label", t("removeCurrency", { currency: code }));
      removeButton.append(trashIcon());

      actions.append(pinButton, removeButton);
      item.append(actions);
    });

    resultList.replaceChildren(fragment);
    addTargetButton.hidden = targets.length >= MAX_TARGET_CURRENCIES;
    if (focusedButton?.dataset.pinCurrency) {
      focusResultPin(focusedButton.dataset.pinCurrency);
    } else if (focusedButton?.dataset.removeCurrency) {
      resultList.querySelector<HTMLButtonElement>(`[data-remove-currency="${focusedButton.dataset.removeCurrency}"]`)?.focus();
    }
  }

  function scheduleResultAnnouncement(): void {
    window.clearTimeout(resultAnnouncementTimer);
    resultAnnouncer.textContent = "";
    if (!readAmount().ok) return;

    resultAnnouncementTimer = window.setTimeout(() => {
      const amount = readAmount();
      const state = getState();
      if (!amount.ok || !state) return;
      const { rateTable, currentInputCurrency, targets } = state;
      const conversions = targets.flatMap((code) => {
        const result = convertAmount(amount.amount, currentInputCurrency, code, rateTable);
        return result === null ? [] : [{ code, result }];
      });
      const first = conversions[0];
      if (!first) return;
      resultAnnouncer.textContent = t(conversions.length > 1 ? "resultAnnouncementMultiple" : "resultAnnouncement", {
        amount: formatInputAmount(amount.amount, getIntlLocale()),
        input: currentInputCurrency,
        result: formatAmount(first.result, first.code, getIntlLocale()),
        currency: currencyName(first.code),
        count: String(conversions.length),
      });
    }, 800);
  }

  resultList.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const removeButton = target?.closest<HTMLButtonElement>("[data-remove-currency]");
    if (removeButton?.dataset.removeCurrency) {
      removeTarget(removeButton.dataset.removeCurrency);
      return;
    }

    const pinButton = target?.closest<HTMLButtonElement>("[data-pin-currency]");
    if (pinButton?.dataset.pinCurrency) {
      pinTarget(pinButton.dataset.pinCurrency);
    }
  });

  return { renderResults, scheduleResultAnnouncement, focusResultPin };
}
