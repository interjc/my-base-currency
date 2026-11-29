import { parseAmountInput } from "../lib/currency";
import { required, type Translator } from "./dom";

export function setupAmountInput(t: Translator, onChange: () => void) {
  const amountForm = required<HTMLFormElement>("#amount-form");
  const amountInput = required<HTMLTextAreaElement>("#amount");
  const amountControl = required<HTMLElement>(".amount-control");
  const amountShell = required<HTMLElement>(".amount-field-shell");
  const amountError = required<HTMLParagraphElement>("#amount-error");
  const clearAmountButton = required<HTMLButtonElement>("#clear-amount");

  function validateAmount(showError: boolean): boolean {
    const parsed = parseAmountInput(amountInput.value);
    if (parsed.ok || parsed.reason === "empty") {
      amountInput.removeAttribute("aria-invalid");
      amountError.textContent = "";
      return true;
    }
    amountInput.setAttribute("aria-invalid", "true");
    amountError.textContent = showError
      ? t(parsed.reason === "too_large" ? "amountTooLarge" : "amountError")
      : "";
    return false;
  }

  function updateClearAmountButton(): void {
    clearAmountButton.disabled = amountInput.value === "";
  }

  const amountMeasure = document.createElement("span");
  amountMeasure.className = "amount-measure";
  amountMeasure.setAttribute("aria-hidden", "true");
  document.body.append(amountMeasure);

  let fittingAmountText = false;

  function stripAmountLineBreaks(): void {
    const cleaned = amountInput.value.replaceAll(/\r\n?|\n/g, " ");
    if (cleaned === amountInput.value) {
      return;
    }

    const cursor = amountInput.selectionStart ?? cleaned.length;
    amountInput.value = cleaned;
    const next = Math.min(cursor, cleaned.length);
    amountInput.setSelectionRange(next, next);
  }

  function fitAmountText(): void {
    if (fittingAmountText) {
      return;
    }

    fittingAmountText = true;
    amountShell.classList.remove("is-wrapping");
    amountShell.dataset.replicatedValue = amountInput.value;
    amountShell.style.fontSize = "";

    const styles = getComputedStyle(amountInput);
    amountMeasure.style.fontFamily = styles.fontFamily;
    amountMeasure.style.fontSize = styles.fontSize;
    amountMeasure.style.fontWeight = styles.fontWeight;
    amountMeasure.style.letterSpacing = styles.letterSpacing;
    const available =
      amountInput.clientWidth
      - Number.parseFloat(styles.paddingInlineStart)
      - Number.parseFloat(styles.paddingInlineEnd);
    const defaultSize = Number.parseFloat(styles.fontSize);
    const minSize = 16;
    const sample = amountInput.value || "0";
    amountMeasure.textContent = sample;
    const textWidth = amountMeasure.getBoundingClientRect().width;

    if (available > 0 && textWidth > available) {
      const next = Math.max(minSize, Math.floor(defaultSize * (available / textWidth)));
      amountShell.style.fontSize = `${next}px`;
      if (next <= minSize) {
        amountMeasure.style.fontSize = `${next}px`;
        if (amountMeasure.getBoundingClientRect().width > available) {
          amountShell.classList.add("is-wrapping");
        }
      }
    }

    fittingAmountText = false;
  }

  function updateMobileBarSize(): void {
    const style = document.documentElement.style;
    if (getComputedStyle(amountForm).position === "fixed") {
      style.setProperty("--mobile-bar-block-size", `${Math.ceil(amountForm.getBoundingClientRect().height)}px`);
    } else {
      style.removeProperty("--mobile-bar-block-size");
    }
  }

  amountForm.addEventListener("submit", (event) => {
    event.preventDefault();
    validateAmount(true);
    amountInput.blur();
  });

  amountInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      amountForm.requestSubmit();
    }
  });

  amountInput.addEventListener("input", () => {
    stripAmountLineBreaks();
    validateAmount(false);
    updateClearAmountButton();
    fitAmountText();
    onChange();
  });
  amountInput.addEventListener("blur", () => validateAmount(true));

  clearAmountButton.addEventListener("click", () => {
    amountInput.value = "";
    validateAmount(false);
    updateClearAmountButton();
    fitAmountText();
    onChange();
    amountInput.focus();
  });

  new ResizeObserver(() => fitAmountText()).observe(amountControl);
  new ResizeObserver(updateMobileBarSize).observe(amountForm);
  window.matchMedia("(max-width: 40rem)").addEventListener("change", updateMobileBarSize);
  if (document.fonts?.ready) {
    void document.fonts.ready.then(() => fitAmountText());
  }

  function refreshCopy(): void {
    updateClearAmountButton();
    validateAmount(amountError.textContent !== "");
    fitAmountText();
  }

  return {
    read: () => parseAmountInput(amountInput.value),
    refreshCopy,
  };
}
