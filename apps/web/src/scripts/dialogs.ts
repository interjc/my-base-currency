import { DEFAULT_INPUT_CURRENCY, MAX_TARGET_CURRENCIES, type CurrencyPreferences } from "../lib/currency";
import { required, type Translator } from "./dom";

interface DialogOptions {
  addTargetButton: HTMLButtonElement;
  t: Translator;
  announce: (message: string) => void;
  getIntlLocale: () => string;
  lookupCurrencyName: (code: string) => string | undefined;
  isReady: () => boolean;
  getCodes: () => string[];
  getPreferences: () => CurrencyPreferences;
  workingTargets: () => string[];
  populateSelect: (select: HTMLSelectElement, selectedCode: string) => void;
  closeLanguageMenu: () => void;
  addTarget: (code: string) => boolean;
  focusResultPin: (code: string) => void;
  onSave: (input: string | null, targets: string[]) => boolean;
}

export function setupDialogs({
  addTargetButton,
  t,
  announce,
  getIntlLocale,
  lookupCurrencyName,
  isReady,
  getCodes,
  getPreferences,
  workingTargets,
  populateSelect,
  closeLanguageMenu,
  addTarget,
  focusResultPin,
  onSave,
}: DialogOptions) {
  const addCurrencyDialog = required<HTMLDialogElement>("#add-currency-dialog");
  const addCurrencySearch = required<HTMLInputElement>("#add-currency-search");
  const addCurrencyList = required<HTMLDivElement>("#add-currency-list");
  const closeAddCurrencyButton = required<HTMLButtonElement>("#close-add-currency");
  const openSettingsButton = required<HTMLButtonElement>("#open-settings");
  const settingsDialog = required<HTMLDialogElement>("#settings-dialog");
  const settingsForm = required<HTMLFormElement>("#settings-form");
  const closeSettingsButton = required<HTMLButtonElement>("#close-settings");
  const cancelSettingsButton = required<HTMLButtonElement>("#cancel-settings");
  const resetSettingsButton = required<HTMLButtonElement>("#reset-settings");
  const defaultInputSelect = required<HTMLSelectElement>("#default-input-currency");
  const currencySearch = required<HTMLInputElement>("#currency-search");
  const targetCurrencyList = required<HTMLDivElement>("#target-currency-list");
  const selectionCount = required<HTMLOutputElement>("#selection-count");
  const targetLimitMessage = required<HTMLParagraphElement>("#target-limit-message");

  let defaultInputChanged = false;

  function filterAddableCurrencies(): void {
    const query = addCurrencySearch.value.trim().toLocaleLowerCase(getIntlLocale());
    for (const choice of addCurrencyList.querySelectorAll<HTMLElement>(".add-currency-choice")) {
      const searchable = choice.dataset.searchable ?? "";
      choice.hidden = query !== "" && !searchable.includes(query);
    }
  }

  function populateAddableCurrencies(): void {
    const active = document.activeElement;
    const focusedCode = active instanceof HTMLButtonElement && addCurrencyList.contains(active)
      ? active.dataset.currency
      : undefined;
    const selected = new Set(workingTargets());
    const fragment = document.createDocumentFragment();

    for (const code of getCodes()) {
      if (selected.has(code)) {
        continue;
      }

      const button = document.createElement("button");
      button.type = "button";
      button.className = "add-currency-choice";
      button.dataset.currency = code;
      button.dataset.searchable = `${code} ${lookupCurrencyName(code) ?? ""}`.toLocaleLowerCase(
        getIntlLocale(),
      );

      const strong = document.createElement("strong");
      strong.textContent = code;
      const small = document.createElement("small");
      small.textContent = lookupCurrencyName(code) ?? t("unknownCurrency");
      button.append(strong, small);
      fragment.append(button);
    }

    addCurrencyList.replaceChildren(fragment);
    filterAddableCurrencies();
    if (focusedCode) {
      const choice = addCurrencyList.querySelector<HTMLButtonElement>(`[data-currency="${focusedCode}"]:not([hidden])`);
      (choice ?? addCurrencySearch).focus();
    }
  }

  function openAddCurrency(): void {
    if (!isReady()) {
      announce(t("settingsNeedRates"));
      return;
    }

    addCurrencySearch.value = "";
    addCurrencyDialog.returnValue = "";
    populateAddableCurrencies();
    addCurrencyDialog.showModal();
    addCurrencySearch.focus();
  }

  function selectedTargetInputs(): HTMLInputElement[] {
    return [...targetCurrencyList.querySelectorAll<HTMLInputElement>("input[type='checkbox']:checked")];
  }

  function updateTargetLimit(announce = false): void {
    const selected = selectedTargetInputs();
    const atLimit = selected.length >= MAX_TARGET_CURRENCIES;
    selectionCount.value = `${selected.length} / ${MAX_TARGET_CURRENCIES}`;
    selectionCount.textContent = selectionCount.value;

    for (const checkbox of targetCurrencyList.querySelectorAll<HTMLInputElement>("input[type='checkbox']")) {
      checkbox.disabled = atLimit && !checkbox.checked;
    }

    targetLimitMessage.textContent = announce && atLimit ? t("targetLimit") : "";
  }

  function filterTargetCurrencies(): void {
    const query = currencySearch.value.trim().toLocaleLowerCase(getIntlLocale());
    for (const choice of targetCurrencyList.querySelectorAll<HTMLElement>(".currency-choice")) {
      const searchable = choice.dataset.searchable ?? "";
      choice.hidden = query !== "" && !searchable.includes(query);
    }
  }

  function populateTargetCurrencies(): void {
    const selected = new Set(getPreferences().targetCurrencies);
    const fragment = document.createDocumentFragment();

    for (const code of getCodes()) {
      const label = document.createElement("label");
      label.className = "currency-choice";
      label.dataset.currency = code;
      label.dataset.searchable = `${code} ${lookupCurrencyName(code) ?? ""}`.toLocaleLowerCase(
        getIntlLocale(),
      );

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.name = "targetCurrency";
      checkbox.value = code;
      checkbox.checked = selected.has(code);

      const marker = document.createElement("span");
      marker.className = "choice-marker";
      marker.setAttribute("aria-hidden", "true");

      const copy = document.createElement("span");
      const strong = document.createElement("strong");
      strong.textContent = code;
      const small = document.createElement("small");
      small.textContent = lookupCurrencyName(code) ?? t("unknownCurrency");
      copy.append(strong, small);

      label.append(checkbox, marker, copy);
      fragment.append(label);
    }

    targetCurrencyList.replaceChildren(fragment);
    updateTargetLimit();
  }

  function openSettings(): void {
    if (!isReady()) {
      announce(t("settingsNeedRates"));
      return;
    }

    closeLanguageMenu();
    populateSelect(defaultInputSelect, getPreferences().inputCurrency);
    defaultInputChanged = false;
    populateTargetCurrencies();
    currencySearch.value = "";
    targetLimitMessage.textContent = "";
    settingsDialog.showModal();
  }

  function preventSearchSubmit(event: KeyboardEvent): void {
    if (event.key === "Enter" && !event.isComposing) event.preventDefault();
  }

  addTargetButton.addEventListener("click", openAddCurrency);
  closeAddCurrencyButton.addEventListener("click", () => addCurrencyDialog.close());
  addCurrencySearch.addEventListener("input", filterAddableCurrencies);
  addCurrencySearch.addEventListener("keydown", preventSearchSubmit);
  addCurrencyList.addEventListener("click", (event) => {
    const choice = event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>("[data-currency]")
      : null;
    const code = choice?.dataset.currency;
    if (code && addTarget(code)) {
      addCurrencyDialog.close(code);
      focusResultPin(code);
    }
  });
  addCurrencyDialog.addEventListener("click", (event) => {
    if (event.target === addCurrencyDialog) {
      addCurrencyDialog.close();
    }
  });
  addCurrencyDialog.addEventListener("close", () => {
    if (!addCurrencyDialog.returnValue && !addTargetButton.hidden && document.activeElement === document.body) {
      addTargetButton.focus();
    }
  });

  openSettingsButton.addEventListener("click", openSettings);
  closeSettingsButton.addEventListener("click", () => settingsDialog.close());
  cancelSettingsButton.addEventListener("click", () => settingsDialog.close());

  defaultInputSelect.addEventListener("change", () => {
    defaultInputChanged = true;
  });
  currencySearch.addEventListener("input", filterTargetCurrencies);
  currencySearch.addEventListener("keydown", preventSearchSubmit);
  targetCurrencyList.addEventListener("change", (event) => {
    if (event.target instanceof HTMLInputElement) {
      updateTargetLimit(true);
    }
  });

  settingsForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const input = defaultInputChanged ? defaultInputSelect.value : null;
    const saved = onSave(input, selectedTargetInputs().map((target) => target.value));
    settingsDialog.close();
    announce(t(saved ? "settingsSaved" : "storageFailed"));
  });

  resetSettingsButton.addEventListener("click", () => {
    defaultInputSelect.value = DEFAULT_INPUT_CURRENCY;
    defaultInputChanged = true;
    for (const input of selectedTargetInputs()) input.checked = false;
    currencySearch.value = "";
    filterTargetCurrencies();
    updateTargetLimit();
  });

  settingsDialog.addEventListener("click", (event) => {
    if (event.target === settingsDialog) {
      settingsDialog.close();
    }
  });

  function refreshAddChoices(): void {
    if (addCurrencyDialog.open) populateAddableCurrencies();
  }

  function refreshSettingsCopy(): void {
    if (!isReady()) return;
    populateSelect(defaultInputSelect, getPreferences().inputCurrency);
    if (settingsDialog.open) {
      populateTargetCurrencies();
      filterTargetCurrencies();
    }
  }

  return {
    isModalOpen: () => addCurrencyDialog.open || settingsDialog.open,
    refreshAddChoices,
    refreshSettingsCopy,
  };
}
