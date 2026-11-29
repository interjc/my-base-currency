import {
  DEFAULT_INPUT_CURRENCY,
  DEFAULT_TARGET_CURRENCY,
  MAX_TARGET_CURRENCIES,
  getEffectiveTargetCurrencies,
  mergePersistedTargets,
  mergeTargetSelection,
  resolveUsablePreferences,
  sanitizeStoredPreferences,
  sortCurrencyCodes,
  type CurrencyPreferences,
} from "../lib/currency";
import { setupAmountInput } from "./amount-input";
import { setupDialogs } from "./dialogs";
import { required } from "./dom";
import { setupLanguage } from "./language";
import { setupRatesClient } from "./rates-client";
import { setupResults } from "./results";
import { readRawStorage, writeRawStorage } from "./storage";

const inputCurrencySelect = required<HTMLSelectElement>("#input-currency");
const addTargetButton = required<HTMLButtonElement>("#add-target");
const syncStatus = required<HTMLElement>("#sync-status");

const storedPreferences = sanitizeStoredPreferences(readRawStorage());
const initialCurrencies = new Set([DEFAULT_TARGET_CURRENCY]);
let preferences: CurrencyPreferences = { ...storedPreferences };
let availableCurrencies = new Set<string>();

const language = setupLanguage(refreshCopy, announceStorageError, () => dialogs.isModalOpen());
const { t, getIntlLocale, lookupCurrencyName } = language;
const amount = setupAmountInput(t, renderAmountChange);
const results = setupResults({
  addTargetButton,
  t,
  getIntlLocale,
  currencyName,
  getState: () => availableCurrencies.size > 0 ? {
    rateTable: Object.fromEntries(ratesClient.rates),
    isRateLoading: ratesClient.isLoading,
    isRateFailed: ratesClient.isFailed,
    currentInputCurrency: preferences.inputCurrency,
    targets: workingTargets(),
    implicit: preferences.targetCurrencies.length === 0,
  } : null,
  readAmount: amount.read,
  onTargetsChange: persistTargets,
});
const dialogs = setupDialogs({
  addTargetButton,
  t,
  announce,
  getIntlLocale,
  lookupCurrencyName,
  isReady: () => availableCurrencies.size > 0,
  getCodes: sortedCurrencyCodes,
  getPreferences: () => preferences,
  workingTargets,
  populateSelect,
  closeLanguageMenu: language.closeLanguageMenu,
  addTarget,
  focusResultPin: results.focusResultPin,
  onSave: saveSettings,
});
const ratesClient = setupRatesClient({
  t,
  getIntlLocale,
  getNeededCodes: () => [preferences.inputCurrency, ...workingTargets()],
  onCurrencies: applyCurrencyList,
  onRatesChange: results.renderResults,
});

function announce(message: string): void {
  syncStatus.textContent = message;
}

function announceStorageError(): void {
  announce(t("storageFailed"));
}

function writePreferences(): boolean {
  const chosenLocale = language.getChosenLocale();
  return writeRawStorage({
    ...(readRawStorage() ?? {}),
    ...(chosenLocale ? { locale: chosenLocale } : {}),
    ...storedPreferences,
  });
}

function workingTargets(): string[] {
  return getEffectiveTargetCurrencies(
    preferences,
    availableCurrencies.size > 0 ? availableCurrencies : initialCurrencies,
  );
}

function setStoredTargets(next: readonly string[]): void {
  storedPreferences.targetCurrencies = mergePersistedTargets(
    next.filter((code) => availableCurrencies.has(code)),
    storedPreferences.targetCurrencies,
    availableCurrencies,
  );
  preferences = resolveUsablePreferences(storedPreferences, availableCurrencies);
}

function persistTargets(next: string[]): void {
  setStoredTargets(next);
  void ratesClient.loadNeededRates();
  if (!writePreferences()) announceStorageError();
}

function addTarget(code: string): boolean {
  const current = workingTargets();
  if (!availableCurrencies.has(code) || current.includes(code) || current.length >= MAX_TARGET_CURRENCIES) {
    return false;
  }
  persistTargets([...current, code]);
  results.renderResults();
  return true;
}

function currencyName(code: string): string {
  const name = lookupCurrencyName(code);
  return name && name !== code ? name : t("unknownCurrency");
}

function sortedCurrencyCodes(): string[] {
  return sortCurrencyCodes(availableCurrencies);
}

function populateSelect(select: HTMLSelectElement, selectedCode: string): void {
  const fragment = document.createDocumentFragment();
  for (const code of sortedCurrencyCodes()) {
    const option = document.createElement("option");
    option.value = code;
    option.textContent = `${code} — ${currencyName(code)}`;
    fragment.append(option);
  }
  select.replaceChildren(fragment);
  select.value = availableCurrencies.has(selectedCode) ? selectedCode : DEFAULT_INPUT_CURRENCY;
}

function renderAmountChange(): void {
  results.renderResults();
  results.scheduleResultAnnouncement();
}

function refreshCopy(): void {
  amount.refreshCopy();
  if (availableCurrencies.size > 0) {
    populateSelect(inputCurrencySelect, preferences.inputCurrency);
    dialogs.refreshSettingsCopy();
  }
  results.renderResults();
  dialogs.refreshAddChoices();
  ratesClient.renderRateStatus();
}

function applyCurrencyList(codes: string[]): void {
  if (codes.length === availableCurrencies.size && codes.every((code) => availableCurrencies.has(code))) return;

  availableCurrencies = new Set(codes);
  preferences = resolveUsablePreferences(storedPreferences, availableCurrencies);
  populateSelect(inputCurrencySelect, preferences.inputCurrency);
  results.renderResults();
  dialogs.refreshAddChoices();
}

function saveSettings(input: string | null, targets: string[]): boolean {
  if (input !== null) {
    storedPreferences.inputCurrency = availableCurrencies.has(input) ? input : DEFAULT_INPUT_CURRENCY;
  }
  setStoredTargets(mergeTargetSelection(workingTargets(), targets));
  const saved = writePreferences();
  populateSelect(inputCurrencySelect, preferences.inputCurrency);
  void ratesClient.loadNeededRates();
  results.renderResults();
  return saved;
}

inputCurrencySelect.addEventListener("change", () => {
  storedPreferences.inputCurrency = inputCurrencySelect.value;
  preferences = resolveUsablePreferences(storedPreferences, availableCurrencies);
  void ratesClient.loadNeededRates();
  if (!writePreferences()) announceStorageError();
  renderAmountChange();
});

language.applyStaticTranslations();
amount.refreshCopy();
language.maybeShowLocalePrompt();
void ratesClient.loadRates();
