import type { MessageKey } from "../lib/i18n";

export type Translator = (key: MessageKey, vars?: Record<string, string>) => string;

export function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Missing calculator element: ${selector}`);
  }
  return element;
}
