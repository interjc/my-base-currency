import {
  DEFAULT_LOCALE,
  LOCALE_META,
  detectSystemLocale,
  isLocale,
  isMessageKey,
  readStoredLocale,
  translate,
  type Locale,
  type MessageKey,
} from "../lib/i18n";
import { required } from "./dom";
import { readRawStorage, writeRawStorage } from "./storage";

export function setupLanguage(
  onChange: () => void,
  onStorageError: () => void,
  isModalOpen: () => boolean,
) {
  const languageSwitcher = required<HTMLDivElement>("#language-switcher");
  const openLanguageButton = required<HTMLButtonElement>("#open-language");
  const languageMenu = required<HTMLDivElement>("#language-menu");
  const languageFlag = required<HTMLSpanElement>("#language-flag");
  const localePrompt = required<HTMLDialogElement>("#locale-prompt");
  const localeAnnouncer = required<HTMLParagraphElement>("#locale-announcer");
  const localePromptFlag = required<HTMLElement>("#locale-prompt-flag");
  const localePromptTitle = required<HTMLElement>("#locale-prompt-title");
  const localePromptCopy = required<HTMLElement>("#locale-prompt-copy");
  const localePromptKeep = required<HTMLButtonElement>("#locale-prompt-keep");
  const localePromptSwitch = required<HTMLButtonElement>("#locale-prompt-switch");

  let locale: Locale = readStoredLocale(readRawStorage()) ?? DEFAULT_LOCALE;
  let currencyNames = new Intl.DisplayNames([LOCALE_META[locale].intl], { type: "currency" });

  let recommendedLocale: Locale | null = null;
  let chosenLocale: Locale | null = null;

  function t(key: MessageKey, vars: Record<string, string> = {}): string {
    return translate(locale, key, vars);
  }

  function refreshFormatters(): void {
    currencyNames = new Intl.DisplayNames([LOCALE_META[locale].intl], { type: "currency" });
  }

  function persistLocale(next: Locale): void {
    chosenLocale = next;
    const saved = writeRawStorage({
      ...(readRawStorage() ?? {}),
      locale: next,
    });
    if (!saved) onStorageError();
  }

  function hasExplicitLocale(): boolean {
    return readStoredLocale(readRawStorage()) !== null;
  }

  function applyStaticTranslations(): void {
    document.documentElement.lang = LOCALE_META[locale].htmlLang;
    document.title = t("pageTitle");
    document.querySelector('meta[name="description"]')?.setAttribute("content", t("pageDescription"));

    for (const element of document.querySelectorAll<HTMLElement>("[data-i18n]")) {
      const key = element.dataset.i18n;
      if (isMessageKey(key)) {
        element.textContent = t(key);
      }
    }

    for (const element of document.querySelectorAll<HTMLElement>("[data-i18n-placeholder]")) {
      const key = element.dataset.i18nPlaceholder;
      if (isMessageKey(key) && "placeholder" in element) {
        (element as HTMLInputElement).placeholder = t(key);
      }
    }

    for (const element of document.querySelectorAll<HTMLElement>("[data-i18n-aria-label]")) {
      const key = element.dataset.i18nAriaLabel;
      if (isMessageKey(key)) {
        element.setAttribute("aria-label", t(key));
      }
    }

    languageFlag.textContent = LOCALE_META[locale].flag;
    updateLanguageMenuSelection();
  }

  function setLocale(next: Locale): void {
    locale = next;
    refreshFormatters();
    applyStaticTranslations();
    onChange();
    persistLocale(next);
  }

  function closeLanguageMenu(restoreFocus = false): void {
    languageMenu.hidden = true;
    openLanguageButton.setAttribute("aria-expanded", "false");
    if (restoreFocus) {
      openLanguageButton.focus();
    }
  }

  function updateLanguageMenuSelection(): void {
    for (const option of languageMenu.querySelectorAll<HTMLButtonElement>("[data-locale]")) {
      option.setAttribute("aria-checked", option.dataset.locale === locale ? "true" : "false");
    }
  }

  function openLanguageMenu(): void {
    languageMenu.hidden = false;
    openLanguageButton.setAttribute("aria-expanded", "true");
    updateLanguageMenuSelection();
    const selected = languageMenu.querySelector<HTMLButtonElement>(`[data-locale="${locale}"]`);
    selected?.focus();
  }

  function handleLanguageMenuKey(event: KeyboardEvent): void {
    const items = [...languageMenu.querySelectorAll<HTMLButtonElement>("[data-locale]")];
    const active = items.findIndex((item) => item === document.activeElement);
    let next: number;
    switch (event.key) {
      case "ArrowDown": next = (active + 1) % items.length; break;
      case "ArrowUp": next = (active + items.length - 1) % items.length; break;
      case "Home": next = 0; break;
      case "End": next = items.length - 1; break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        closeLanguageMenu(true);
        return;
      case "Tab":
        window.setTimeout(() => closeLanguageMenu(), 0);
        return;
      default: return;
    }
    event.preventDefault();
    items[next]?.focus();
  }

  function fillLocalePrompt(recommended: Locale): void {
    const promptText = (key: MessageKey) => translate(recommended, key);
    localePrompt.lang = LOCALE_META[recommended].htmlLang;
    localePromptFlag.textContent = LOCALE_META[recommended].flag;
    localePromptTitle.textContent = promptText("localePromptTitle");
    localePromptCopy.textContent = promptText("localePromptBody");
    localePromptKeep.textContent = promptText("localePromptKeep");
    localePromptSwitch.textContent = promptText("localePromptSwitch");
  }

  function maybeShowLocalePrompt(): void {
    if (hasExplicitLocale()) {
      return;
    }

    const detected = detectSystemLocale(navigator.languages.length > 0
      ? navigator.languages
      : [navigator.language]);
    if (!detected || detected === DEFAULT_LOCALE) {
      return;
    }

    recommendedLocale = detected;
    fillLocalePrompt(detected);
    // show() runs dialog focusing steps even when the page stays interactive.
    localePrompt.inert = true;
    localePrompt.show();
    localePrompt.inert = false;
    localeAnnouncer.lang = localePrompt.lang;
    localeAnnouncer.textContent = localePromptTitle.textContent;
  }

  function dismissLocalePrompt(nextLocale?: Locale): void {
    if (nextLocale) {
      setLocale(nextLocale);
    } else if (!hasExplicitLocale()) {
      persistLocale(locale);
    }
    recommendedLocale = null;
    localeAnnouncer.textContent = "";
    if (localePrompt.open) {
      localePrompt.close();
    }
  }

  openLanguageButton.addEventListener("click", () => {
    if (languageMenu.hidden) {
      openLanguageMenu();
    } else {
      closeLanguageMenu();
    }
  });

  openLanguageButton.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    openLanguageMenu();
    const options = languageMenu.querySelectorAll<HTMLButtonElement>("[data-locale]");
    options[event.key === "ArrowDown" ? 0 : options.length - 1]?.focus();
  });

  languageMenu.addEventListener("keydown", handleLanguageMenuKey);
  languageMenu.addEventListener("click", (event) => {
    const option = event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>("[data-locale]")
      : null;
    if (!option || !isLocale(option.dataset.locale)) {
      return;
    }

    if (localePrompt.open) dismissLocalePrompt(option.dataset.locale);
    else setLocale(option.dataset.locale);
    closeLanguageMenu(true);
  });

  document.addEventListener("click", (event) => {
    if (
      !languageMenu.hidden &&
      event.target instanceof Node &&
      !languageSwitcher.contains(event.target)
    ) {
      closeLanguageMenu();
    }
  });

  languageSwitcher.addEventListener("focusout", (event) => {
    const next = event.relatedTarget;
    if (next instanceof Node && languageSwitcher.contains(next)) {
      return;
    }
    closeLanguageMenu();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && localePrompt.open && !isModalOpen()) {
      event.preventDefault();
      dismissLocalePrompt();
    }
  });

  localePromptKeep.addEventListener("click", () => dismissLocalePrompt());
  localePromptSwitch.addEventListener("click", () => {
    if (recommendedLocale) {
      dismissLocalePrompt(recommendedLocale);
    }
  });

  return {
    t,
    getIntlLocale: () => LOCALE_META[locale].intl,
    getChosenLocale: () => chosenLocale,
    lookupCurrencyName: (code: string) => currencyNames.of(code),
    closeLanguageMenu,
    applyStaticTranslations,
    maybeShowLocalePrompt,
  };
}
