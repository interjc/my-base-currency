import { expect, test, type Page, type Route } from "@playwright/test";

const preferencesKey = "base-money.preferences.v1";
const rateTableCachedAt = Date.now();

const ratePayload = {
  rates: {
    USD: 1,
    CNY: 7,
    JPY: 150,
    EUR: 0.9,
    GBP: 0.8,
    AUD: 1.5,
    CAD: 1.35,
  },
  baseCode: "USD",
  sourceUpdatedAt: 1_800_000_000,
  sourceNextUpdateAt: 1_800_003_600,
  cacheStatus: "hit",
};

const ratesUrl = (url: URL) => url.pathname === "/api/rates";
const currenciesUrl = "**/api/currencies";

function requestSymbols(url: string): string[] {
  return new URL(url).searchParams.get("symbols")?.split(",") ?? [];
}

function fulfillRates(route: Route, {
  rates = ratePayload.rates as Record<string, number>,
  cachedAt = rateTableCachedAt,
  sourceUpdatedAt = ratePayload.sourceUpdatedAt,
  cacheStatus = ratePayload.cacheStatus,
} = {}) {
  const symbols = requestSymbols(route.request().url());
  expect(symbols.length).toBeGreaterThan(0);
  expect(new Set(symbols.filter((code) => code !== "USD")).size).toBeLessThanOrEqual(6);
  const requested = symbols.filter((code) => code !== "USD");
  return route.fulfill({
    json: {
      ...ratePayload,
      rates: {
        USD: 1,
        ...Object.fromEntries(requested.filter((code) => Object.hasOwn(rates, code)).map((code) => [code, rates[code]])),
      },
      missing: requested.filter((code) => !Object.hasOwn(rates, code)),
      cachedAt,
      sourceUpdatedAt,
      cacheStatus,
    },
  });
}

function fulfillCurrencies(route: Route, codes = Object.keys(ratePayload.rates)) {
  return route.fulfill({
    json: {
      baseCode: ratePayload.baseCode,
      currencies: [...codes].sort(),
      sourceUpdatedAt: ratePayload.sourceUpdatedAt,
      cachedAt: Date.now(),
      cacheStatus: ratePayload.cacheStatus,
    },
  });
}

function readPreferences(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), preferencesKey);
}

test.beforeEach(async ({ page }) => {
  await page.route(currenciesUrl, (route) => fulfillCurrencies(route));
  await page.route(ratesUrl, (route) => fulfillRates(route));
  await page.goto("/");
  await expect(page.locator("[data-result-value]")).toHaveAttribute("data-raw-value", "700");
});

test("requests only the input and effective targets alongside the currency list", async ({ page }) => {
  const catalogue = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(currenciesUrl, async (route) => {
    catalogue.resolve();
    await release.promise;
    await fulfillCurrencies(route);
  }, { times: 1 });

  const requested = page.waitForRequest((request) => ratesUrl(new URL(request.url())));
  try {
    await page.reload();
    await catalogue.promise;
    expect(requestSymbols((await requested).url())).toEqual(["CNY", "USD"]);
  } finally {
    release.resolve();
  }
  await expect(page.locator("[data-result-value]")).toHaveAttribute("data-raw-value", "700");
});

test("requests only the newly selected input currency", async ({ page }) => {
  const requested: string[][] = [];
  page.on("request", (request) => {
    if (ratesUrl(new URL(request.url()))) requested.push(requestSymbols(request.url()));
  });

  await page.locator("#input-currency").selectOption("JPY");
  await expect(page.getByText("1 JPY ≈")).toBeVisible();
  await expect(page.locator('[data-currency="CNY"] [data-result-value]')).not.toHaveAttribute("data-raw-value", "");
  expect(requested).toEqual([["JPY"]]);
});

test("picks up a new target while the selected input rate is pending", async ({ page }) => {
  const requested: string[][] = [];
  const release = Promise.withResolvers<void>();
  await page.route(ratesUrl, async (route) => {
    const symbols = requestSymbols(route.request().url());
    requested.push(symbols);
    if (symbols.includes("JPY")) await release.promise;
    await fulfillRates(route);
  });

  const euro = page.locator('#result-list [data-currency="EUR"]');
  try {
    await page.locator("#input-currency").selectOption("JPY");
    await page.locator("#add-target").click();
    await page.locator('.add-currency-choice[data-currency="EUR"]').click();
    await expect(euro).toHaveClass(/is-loading/);
  } finally {
    release.resolve();
  }

  await expect(euro.locator("[data-result-value]")).toHaveAttribute("data-raw-value", "0.6");
  expect(requested).toEqual([["JPY"], ["EUR"]]);
});

test("shows loading for a new target and keeps existing results if its request fails", async ({ page }) => {
  const requested = Promise.withResolvers<string[]>();
  const release = Promise.withResolvers<void>();
  await page.route(ratesUrl, async (route) => {
    requested.resolve(requestSymbols(route.request().url()));
    await release.promise;
    await route.fulfill({ status: 503, json: { error: "rates_unavailable" } });
  }, { times: 1 });

  await page.locator("#add-target").click();
  await page.locator('.add-currency-choice[data-currency="JPY"]').click();
  const yen = page.locator('#result-list [data-currency="JPY"]');
  const yuan = page.locator('[data-currency="CNY"] [data-result-value]');
  try {
    expect(await requested.promise).toEqual(["JPY"]);
    await expect(yen).toHaveClass(/is-loading/);
    await expect(yen).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#sync-status")).toHaveText("等待汇率同步");
    await expect(yuan).toHaveAttribute("data-raw-value", "700");
  } finally {
    release.resolve();
  }
  await expect(yen).not.toHaveClass(/is-loading/);
  await expect(yen).not.toHaveAttribute("aria-busy");
  await expect(yen.locator("small")).toHaveText("汇率加载失败");
  await expect(page.locator("#sync-status")).toContainText("正在重试");
  await expect(page.locator("#retry-refresh")).toBeVisible();
  await expect(yuan).toHaveAttribute("data-raw-value", "700");

  await page.locator("#retry-refresh").click();
  await expect(yen.locator("[data-result-value]")).toHaveAttribute("data-raw-value", "15000");
  await expect(page.locator("#retry-refresh")).toBeHidden();
});

test("clears the warning when a later subset request recovers a failed row", async ({ page }) => {
  await page.route(ratesUrl, (route) => route.fulfill({ status: 503, json: { error: "rates_unavailable" } }), { times: 1 });
  await page.locator("#add-target").click();
  await page.locator('.add-currency-choice[data-currency="JPY"]').click();
  await expect(page.locator("#retry-refresh")).toBeVisible();

  const requested = page.waitForRequest((request) => ratesUrl(new URL(request.url())));
  await page.locator("#add-target").click();
  await page.locator('.add-currency-choice[data-currency="EUR"]').click();
  expect(requestSymbols((await requested).url())).toEqual(["EUR", "JPY"]);
  await expect(page.locator('[data-currency="JPY"] [data-result-value]')).toHaveAttribute("data-raw-value", "15000");
  await expect(page.locator("#retry-refresh")).toBeHidden();
  await expect(page.locator("#source-note-status")).toContainText("更新于");
});

test("shows an unsupported rate separately from a failed load", async ({ page }) => {
  await page.route(ratesUrl, (route) => fulfillRates(route, { rates: { USD: 1, CNY: 7 } }), { times: 1 });
  await page.locator("#add-target").click();
  await page.locator('.add-currency-choice[data-currency="JPY"]').click();
  await expect(page.locator('#result-list [data-currency="JPY"] small')).toHaveText("汇率不可用");
  await expect(page.locator("#retry-refresh")).toBeHidden();
});

for (const changedField of ["cachedAt", "sourceUpdatedAt"] as const) {
  test(`refreshes all active rates when a subset has a different ${changedField}`, async ({ page }) => {
    const requested: string[][] = [];
    const pendingFull = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const changedVersion = { [changedField]: changedField === "cachedAt" ? rateTableCachedAt + 1_000 : ratePayload.sourceUpdatedAt + 1 };
    await page.route(ratesUrl, async (route) => {
      const symbols = requestSymbols(route.request().url());
      requested.push(symbols);
      if (symbols.includes("CNY")) {
        pendingFull.resolve();
        await release.promise;
      }
      await fulfillRates(route, { ...changedVersion, rates: { USD: 1, CNY: 8, JPY: 160 } });
    });

    const yuan = page.locator('[data-currency="CNY"] [data-result-value]');
    const yen = page.locator('#result-list [data-currency="JPY"]');
    try {
      await page.locator("#add-target").click();
      await page.locator('.add-currency-choice[data-currency="JPY"]').click();
      await pendingFull.promise;
      await expect(yuan).toHaveAttribute("data-raw-value", "700");
      await expect(yen).toHaveAttribute("aria-busy", "true");
    } finally {
      release.resolve();
    }

    await expect(yuan).toHaveAttribute("data-raw-value", "800");
    await expect(yen.locator("[data-result-value]")).toHaveAttribute("data-raw-value", "16000");
    expect(requested).toEqual([["JPY"], ["CNY", "JPY", "USD"]]);
  });
}

test("stays within six non-USD symbols with five targets and a distinct input", async ({ page }) => {
  await page.evaluate((key) => {
    localStorage.setItem(key, JSON.stringify({
      inputCurrency: "CAD",
      targetCurrencies: ["CNY", "JPY", "EUR", "GBP", "AUD", "CHF"],
    }));
  }, preferencesKey);
  const requested = page.waitForRequest((request) => ratesUrl(new URL(request.url())));
  await page.reload();
  expect(requestSymbols((await requested).url())).toEqual(["AUD", "CAD", "CNY", "EUR", "GBP", "JPY"]);
  await expect(page.locator("#result-list li")).toHaveCount(5);
});

test("puts rate freshness into the footer and hides the currency hint", async ({ page }) => {
  await expect(page.getByText("选择后会记住，下次打开仍使用这个币种。")).toHaveCount(0);
  await expect(page.locator(".sync-strip")).toHaveCount(0);
  await expect(page.locator(".source-note")).toContainText("ExchangeRate-API");
  await expect(page.locator(".source-note")).toContainText("更新于");
});

test("converts USD into the default CNY home currency", async ({ page }) => {
  const amountInput = page.getByLabel("金额", { exact: true });
  await expect(amountInput).toHaveValue("100");
  await expect(page.locator('[data-currency="CNY"] [data-result-value]')).toHaveAttribute(
    "data-raw-value",
    "700",
  );

  await amountInput.fill("10");

  const result = page.locator('[data-currency="CNY"] [data-result-value]');
  await expect(result).toHaveAttribute("data-raw-value", "70");
  await expect(page.getByText("1 USD ≈ 7 CNY")).toBeVisible();
  const fallback = page.locator('#result-list [data-currency="CNY"]');
  await expect(fallback).toHaveAttribute("data-default", "true");
  await expect(fallback.locator(".result-code")).toHaveText("CNY 人民币");
  await expect(fallback.getByRole("button")).toHaveCount(0);

  await page.getByRole("button", { name: "清空金额" }).click();
  await expect(amountInput).toHaveValue("");
  await expect(result).toHaveText("—");
  await expect(page.getByRole("button", { name: "清空金额" })).toBeDisabled();
});

test("distinguishes grouped, decimal-comma, and malformed amounts", async ({ page }) => {
  const amount = page.locator("#amount");
  const result = page.locator('[data-currency="CNY"] [data-result-value]');
  await amount.fill("1,299");
  await expect(result).toHaveAttribute("data-raw-value", "9093");
  await amount.fill("64,5");
  await expect(result).toHaveAttribute("data-raw-value", "451.5");
  await expect(page.locator("#result-announcer")).toHaveText("64.5 USD 约等于 ¥451.50（人民币）");
  await amount.fill("0.0000001");
  await expect(page.locator("#result-announcer")).toContainText("0.0000001 USD");

  await amount.fill("12 34");
  await amount.blur();
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#amount-error")).toContainText("请输入一个非负金额");
  await expect(page.locator("#result-announcer")).toBeEmpty();
  await expect(result).toHaveText("—");

  await amount.fill("12\n99");
  await expect(amount).toHaveValue("12 99");
  await expect(result).toHaveText("—");
  await amount.fill("1000000000000001");
  await amount.blur();
  await expect(page.locator("#amount-error")).toContainText("金额不能超过");
  await amount.fill("12 345");
  await expect(amount).not.toHaveAttribute("aria-invalid", "true");
  await expect(result).toHaveAttribute("data-raw-value", "86415");
});

test("shrinks or wraps a long amount so it stays inside the field", async ({ page }) => {
  const amountInput = page.getByLabel("金额", { exact: true });
  await amountInput.fill(`0.${"1234567890".repeat(7)}`);

  const fieldSize = await page.evaluate(() => {
    const field = document.querySelector("#amount");
    const control = document.querySelector(".amount-control");
    if (!(field instanceof HTMLElement) || !(control instanceof HTMLElement)) {
      throw new Error("Amount control is missing");
    }
    return {
      overflow: field.scrollWidth > field.clientWidth + 2 || control.scrollWidth > control.clientWidth + 2,
      fontSize: Number.parseFloat(getComputedStyle(field).fontSize),
    };
  });
  expect(fieldSize.overflow).toBe(false);
  expect(fieldSize.fontSize).toBeGreaterThanOrEqual(16);
  await expect(page.locator('[data-currency="CNY"] [data-result-value]')).not.toHaveText("—");
});

test("persists the input currency chosen on the calculator", async ({ page }) => {
  await page.locator("#input-currency").selectOption("JPY");
  await expect(page.getByText("1 JPY ≈")).toBeVisible();

  await page.reload();
  await expect(page.locator("#input-currency")).toHaveValue("JPY");
  await expect(page.getByText("1 JPY ≈")).toBeVisible();

  const stored = await page.evaluate(() => localStorage.getItem("base-money.preferences.v1"));
  expect(stored).toContain('"inputCurrency":"JPY"');
});

test("adds and removes home currencies from the result list", async ({ page }) => {
  await expect(page.locator(".formula-note")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "添加本位币" })).toBeVisible();

  await page.getByRole("button", { name: "添加本位币" }).click();
  const search = page.locator("#add-currency-search");
  await search.fill("JPY");
  await search.press("Enter");
  await expect(page.locator("#add-currency-dialog")).toBeVisible();
  await page.locator('.add-currency-choice[data-currency="JPY"]').click();
  await expect(page.locator('[data-pin-currency="JPY"]')).toBeFocused();
  await expect(page.locator('#result-list [data-currency="JPY"]')).toBeVisible();
  await expect(page.locator('#result-list [data-currency="CNY"]')).toBeVisible();

  const yenCard = page.locator('#result-list [data-currency="JPY"]');
  await yenCard.hover();
  await yenCard.getByRole("button", { name: "删除 JPY" }).click();
  await expect(page.locator('[data-remove-currency="CNY"]')).toBeFocused();
  await expect(page.locator('#result-list [data-currency="JPY"]')).toHaveCount(0);
  await expect(page.locator('#result-list [data-currency="CNY"]')).toBeVisible();

  await page.reload();
  await expect(page.locator('#result-list [data-currency="CNY"]')).toBeVisible();
  await expect(page.locator('#result-list [data-currency="JPY"]')).toHaveCount(0);

  const stored = await page.evaluate(() => localStorage.getItem("base-money.preferences.v1"));
  expect(stored).toContain("CNY");
  expect(stored).not.toContain("JPY");
});

test("pins a home currency to the top and remembers the order", async ({ page }) => {
  await page.getByRole("button", { name: "添加本位币" }).click();
  await page.locator('.add-currency-choice[data-currency="JPY"]').click();
  await expect(page.locator("#result-list li").first()).toHaveAttribute("data-currency", "CNY");

  const yenCard = page.locator('#result-list [data-currency="JPY"]');
  await yenCard.hover();
  await yenCard.getByRole("button", { name: "置顶 JPY" }).click();
  await expect(page.locator('[data-pin-currency="JPY"]')).toBeFocused();
  await expect(page.locator("#result-list li").first()).toHaveAttribute("data-currency", "JPY");

  await page.reload();
  await expect(page.locator("#result-list li").first()).toHaveAttribute("data-currency", "JPY");
  await expect(page.locator("#result-list li").nth(1)).toHaveAttribute("data-currency", "CNY");

  const stored = await page.evaluate(() => localStorage.getItem("base-money.preferences.v1"));
  expect(stored).toMatch(/"targetCurrencies":\["JPY","CNY"\]/);
});

test("hides the add control once five home currencies are selected", async ({ page }) => {
  await page.getByRole("button", { name: "设置" }).click();
  for (const code of ["CNY", "JPY", "EUR", "GBP"]) {
    await page.locator(`.currency-choice[data-currency="${code}"] input`).check();
  }
  await page.getByRole("button", { name: "保存设置" }).click();
  await page.getByRole("button", { name: "添加本位币" }).click();
  await page.locator('.add-currency-choice[data-currency="AUD"]').click();
  await expect(page.locator('[data-pin-currency="AUD"]')).toBeFocused();
  await expect(page.getByRole("button", { name: "添加本位币" })).toBeHidden();
});

test("saves a default input and multiple target currencies", async ({ page }) => {
  await page.getByRole("button", { name: "设置" }).click();
  await expect(page.getByRole("button", { name: "保存设置" })).toBeInViewport();
  await page.getByLabel("默认输入币种").selectOption("EUR");

  await page.locator('.currency-choice[data-currency="JPY"] input').check();
  await page.locator('.currency-choice[data-currency="GBP"] input').check();
  await page.getByRole("button", { name: "保存设置" }).click();

  await expect(page.getByLabel("这次使用的币种")).toHaveValue("EUR");
  await page.getByLabel("金额", { exact: true }).fill("9");
  await expect(page.locator('[data-currency="JPY"] [data-result-value]')).toHaveAttribute(
    "data-raw-value",
    "1500",
  );
  await expect(page.locator('[data-currency="JPY"] [data-result-value]')).toHaveText("¥1,500");
  await expect(page.locator('#result-list [data-currency="GBP"]')).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("这次使用的币种")).toHaveValue("EUR");
  await expect(page.locator('[data-currency="JPY"]')).toBeVisible();
});

test("keeps settings search and restore defaults within the draft until Save", async ({ page }) => {
  const settings = page.locator("#settings-dialog");
  const trigger = page.locator("#open-settings");
  const select = page.locator("#default-input-currency");
  const yen = settings.locator('.currency-choice[data-currency="JPY"] input');

  await trigger.click();
  await select.selectOption("EUR");
  await yen.check();
  await page.locator("#save-settings").click();
  const saved = await readPreferences(page);

  await trigger.click();
  await settings.getByRole("searchbox").fill("JPY");
  await settings.getByRole("searchbox").press("Enter");
  await expect(settings).toBeVisible();
  await page.locator("#reset-settings").click();
  await expect(settings).toBeVisible();
  await expect(select).toHaveValue("USD");
  await expect(yen).not.toBeChecked();
  expect(await readPreferences(page)).toBe(saved);

  await page.locator("#cancel-settings").click();
  await trigger.click();
  await expect(select).toHaveValue("EUR");
  await expect(yen).toBeChecked();
  await page.locator("#reset-settings").click();
  await page.locator("#save-settings").press("Enter");
  await expect(settings).toBeHidden();
  await expect(page.locator("#input-currency")).toHaveValue("USD");
  await expect(page.locator('#result-list [data-currency="CNY"]')).toHaveAttribute("data-default", "true");
  expect(JSON.parse((await readPreferences(page)) ?? "{}")).toMatchObject({
    inputCurrency: "USD", targetCurrencies: [],
  });
});

test("announces storage write failure while keeping settings applied", async ({ page }) => {
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new Error("disabled"); };
  });
  await page.locator("#open-settings").click();
  await page.locator("#default-input-currency").selectOption("EUR");
  await page.locator("#save-settings").click();
  await expect(page.locator("#input-currency")).toHaveValue("EUR");
  await expect(page.locator("#sync-status")).toHaveText("设置已应用，但浏览器没有保存它");
});

test("keeps an unavailable saved target through preference edits and reloads", async ({ page }) => {
  await page.evaluate((key) => {
    localStorage.setItem(key, JSON.stringify({ inputCurrency: "JPY", targetCurrencies: ["JPY", "EUR"] }));
  }, preferencesKey);
  await page.route(currenciesUrl, (route) => fulfillCurrencies(route, ["USD", "CNY", "EUR"]), { times: 1 });
  await page.route(ratesUrl, (route) => fulfillRates(route, { rates: { USD: 1, CNY: 7, EUR: 0.9 } }), { times: 1 });
  await page.reload();
  await expect(page.locator('#result-list [data-currency="EUR"]')).toBeVisible();
  await expect(page.locator('#result-list [data-currency="JPY"]')).toHaveCount(0);
  await expect(page.locator("#input-currency")).toHaveValue("USD");
  await page.locator("#open-settings").click();
  await expect(page.locator("#default-input-currency")).toHaveValue("USD");
  await page.locator("#save-settings").click();
  expect(JSON.parse((await readPreferences(page)) ?? "{}").inputCurrency).toBe("JPY");
  await page.locator("#input-currency").selectOption("EUR");
  await page.locator('[data-pin-currency="EUR"]').focus();
  await page.locator('[data-pin-currency="EUR"]').press("Enter");
  expect(JSON.parse((await readPreferences(page)) ?? "{}").targetCurrencies).toEqual(["EUR", "JPY"]);

  await page.reload();
  await expect(page.locator('#result-list [data-currency="JPY"]')).toBeVisible();
});

test("restores the default input and keeps unavailable targets when saving the reset draft", async ({ page }) => {
  await page.evaluate((key) => {
    localStorage.setItem(key, JSON.stringify({ inputCurrency: "jpy", targetCurrencies: ["jpy", "EUR"] }));
  }, preferencesKey);
  await page.route(currenciesUrl, (route) => fulfillCurrencies(route, ["USD", "CNY", "EUR"]), { times: 1 });
  await page.route(ratesUrl, (route) => fulfillRates(route, { rates: { USD: 1, CNY: 7, EUR: 0.9 } }), { times: 1 });
  await page.reload();
  await expect(page.locator('#result-list [data-currency="EUR"]')).toBeVisible();
  await page.locator("#open-settings").click();
  await page.locator("#reset-settings").click();
  await page.locator("#save-settings").click();
  await expect(page.locator('#result-list [data-currency="CNY"]')).toHaveAttribute("data-default", "true");
  expect(JSON.parse((await readPreferences(page)) ?? "{}")).toMatchObject({
    inputCurrency: "USD", targetCurrencies: ["JPY"],
  });

  await page.reload();
  await expect(page.locator("#input-currency")).toHaveValue("USD");
  await expect(page.locator('#result-list [data-currency="JPY"]')).toBeVisible();
  await expect(page.locator('#result-list [data-currency="EUR"]')).toHaveCount(0);
});

test("recovers from an initial 503 without losing the typed amount", async ({ page }) => {
  await page.route(ratesUrl, (route) => route.fulfill({
    status: 503, json: { error: "rates_unavailable", message: "Rates unavailable" },
  }), { times: 1 });
  await page.reload();
  await expect(page.locator("#rates-error")).toBeVisible();

  await page.locator("#amount").fill("21");
  await page.locator("#retry-rates").click();
  await expect(page.locator("#rates-error")).toBeHidden();
  await expect(page.locator("#amount")).toHaveValue("21");
  await expect(page.locator("[data-result-value]")).toHaveAttribute("data-raw-value", "147");
});

test("recovers a failed startup currency list on the next automatic refresh", async ({ page }) => {
  await page.clock.install();
  let requests = 0;
  await page.route(currenciesUrl, (route) => {
    requests += 1;
    return requests === 1
      ? route.fulfill({ status: 503, json: { error: "rates_unavailable" } })
      : fulfillCurrencies(route);
  });
  await page.reload();
  await expect(page.locator("#rates-error")).toBeVisible();
  await page.locator("#amount").fill("21");

  await page.clock.fastForward(66_000);
  await expect(page.locator("#rates-error")).toBeHidden();
  await expect(page.locator("[data-result-value]")).toHaveAttribute("data-raw-value", "147");
  expect(requests).toBe(2);
});

test("times out a stalled rate request and enables Retry", async ({ page }) => {
  await page.route(ratesUrl, () => {
    // Leave the request pending until the client's deadline aborts it.
  }, { times: 1 });
  await page.reload();
  await expect(page.locator("#rates-error")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#retry-rates")).toBeEnabled();
  await page.locator("#retry-rates").click();
  await expect(page.locator("[data-result-value]")).toHaveAttribute("data-raw-value", "700");
});

test("labels a stale response as cached data", async ({ page }) => {
  await page.route(ratesUrl, (route) => fulfillRates(route, {
    cachedAt: Date.now() - 3_600_000,
    cacheStatus: "stale",
  }), { times: 1 });
  await page.reload();
  await expect(page.locator("#sync-signal")).toHaveClass(/is-warning/);
  await expect(page.locator("#source-note-status")).toContainText("缓存于");
  await expect(page.locator("[data-result-value]")).toHaveAttribute("data-raw-value", "700");
  await page.locator("#retry-refresh").click();
  await expect(page.locator("#sync-signal")).not.toHaveClass(/is-warning/);
});

test("keeps the results when a scheduled rate refresh fails and offers Retry", async ({ page }) => {
  const now = Date.now();
  await page.clock.install({ time: now });
  let requests = 0;
  await page.route(ratesUrl, (route) => {
    requests += 1;
    if (requests === 2) return route.fulfill({ status: 503, json: { error: "rates_unavailable" } });
    return fulfillRates(route, {
      cachedAt: requests === 1 ? now : now + 3_606_000,
      rates: { ...ratePayload.rates, CNY: requests === 1 ? 7 : 8 },
    });
  });
  await page.reload();
  await page.locator("#amount").fill("21");
  const result = page.locator("[data-result-value]");
  await expect(result).toHaveAttribute("data-raw-value", "147");

  await page.clock.fastForward(3_606_000);
  await expect(page.locator("#source-note-status")).toContainText("汇率可能已过期");
  await expect(page.locator("#sync-signal")).toHaveClass(/is-warning/);
  await expect(page.locator("#rates-error")).toBeHidden();
  await expect(result).toHaveAttribute("data-raw-value", "147");

  await page.locator("#retry-refresh").click();
  await expect(result).toHaveAttribute("data-raw-value", "168");
  await expect(page.locator("#sync-signal")).not.toHaveClass(/is-warning/);
  expect(requests).toBe(3);
});

test("refreshes rates on visibility using elapsed time and keeps focus in the add dialog", async ({ page }) => {
  const now = Date.now();
  await page.clock.install({ time: now });
  const availableAfter = now + 3_605_000;
  let requests = 0;
  let currencyRequests = 0;
  await page.route(currenciesUrl, (route) => {
    currencyRequests += 1;
    return fulfillCurrencies(route, currencyRequests <= 2 ? undefined : ["USD", "CNY", "EUR"]);
  });
  await page.route(ratesUrl, (route) => {
    requests += 1;
    const rates = requests <= 2
      ? { ...ratePayload.rates, CNY: requests === 1 ? 7 : 9 }
      : { USD: 1, CNY: 10, EUR: 0.9 };
    return fulfillRates(route, {
      cachedAt: requests === 1 ? now : availableAfter,
      rates,
    });
  });
  await page.reload();
  const result = page.locator("[data-result-value]");
  await expect(result).toHaveAttribute("data-raw-value", "700");

  await page.locator("#add-target").click();
  const choice = page.locator('.add-currency-choice[data-currency="JPY"]');
  await choice.focus();

  await page.clock.setSystemTime(now + 24 * 3_600_000);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(result).toHaveAttribute("data-raw-value", "700");

  await page.evaluate(() => {
    const readElapsed = performance.now.bind(performance);
    performance.now = () => readElapsed() + 3_605_000;
    document.dispatchEvent(new Event("visibilitychange"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(result).toHaveAttribute("data-raw-value", "900");
  expect(requests).toBe(2);
  expect(currencyRequests).toBe(2);
  await expect(choice).toBeFocused();

  await page.evaluate(() => {
    const readElapsed = performance.now.bind(performance);
    performance.now = () => readElapsed() + 3_605_000;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(result).toHaveAttribute("data-raw-value", "1000");
  await expect(page.locator("#add-currency-search")).toBeFocused();
  expect(currencyRequests).toBe(3);
});

test("enforces five target slots and avoids horizontal overflow", async ({ page }) => {
  await page.getByRole("button", { name: "设置" }).click();

  for (const code of ["CNY", "JPY", "EUR", "GBP", "AUD"]) {
    await page.locator(`.currency-choice[data-currency="${code}"] input`).check();
  }

  await expect(page.locator('.currency-choice[data-currency="CAD"] input')).toBeDisabled();
  await expect(page.getByText(/已选择 5 个本位币/)).toBeVisible();
  await page.getByRole("button", { name: "取消" }).click();

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

test("keeps only the Chinese slogan and hides English intro copy", async ({ page }) => {
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("看心里有数的价格");
  await expect(page.locator(".intro-copy")).toHaveCount(0);
  await expect(page.locator(".intro .eyebrow")).toHaveCount(0);
  await expect(page.getByText("PERSONAL CURRENCY CONVERTER")).toHaveCount(0);
});

test("uses arrow keys, Home, End, Escape and Tab in the language menu", async ({ page }) => {
  const trigger = page.locator("#open-language");
  const menu = page.getByRole("menu");
  await trigger.press("ArrowDown");
  await expect(menu.getByRole("menuitemradio", { name: "简体中文" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitemradio", { name: "繁體中文" })).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowUp");
  await expect(menu.getByRole("menuitemradio", { name: "English" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitemradio", { name: "简体中文" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitemradio", { name: "English" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.press("Enter");
  await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();
  await expect(page.locator("#open-settings")).toBeFocused();
});

test("switches language from the header control and persists it with currency preferences", async ({
  page,
}) => {
  await page.getByRole("button", { name: "语言" }).click();
  await page.getByRole("menuitemradio", { name: "English" }).click();

  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Know the price in your head");
  await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
  await expect(page.getByText("PERSONAL CURRENCY CONVERTER")).toHaveCount(0);

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Default input currency").selectOption("EUR");
  await page.locator('.currency-choice[data-currency="JPY"] input').check();
  await page.getByRole("button", { name: "Save settings" }).click();

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Know the price in your head");
  await expect(page.locator("#input-currency")).toHaveValue("EUR");
  await expect(page.locator('[data-currency="JPY"]')).toBeVisible();

  const stored = await page.evaluate(() => localStorage.getItem("base-money.preferences.v1"));
  expect(stored).toContain('"locale":"en"');
  expect(stored).toContain('"inputCurrency":"EUR"');
  expect(stored).toContain("JPY");
});

test("can switch to Traditional Chinese and Japanese", async ({ page }) => {
  await page.getByRole("button", { name: "语言" }).click();
  await page.getByRole("menuitemradio", { name: "繁體中文" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("看心裡有數的價格");
  await expect(page.getByRole("button", { name: "設定" })).toBeVisible();

  await page.getByRole("button", { name: "語言" }).click();
  await page.getByRole("menuitemradio", { name: "日本語" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("心でわかる値段");
  await expect(page.getByRole("button", { name: "設定" })).toBeVisible();
});

test.describe("language recommendation", () => {
  test.use({ locale: "en-US" });

  test("recommends the system language without auto-switching", async ({ page }) => {
    const prompt = page.getByRole("dialog", { name: "Use English?" });
    await expect(prompt).toBeVisible();
    await expect(prompt).toHaveAttribute("lang", "en");
    await expect(prompt).toHaveAttribute("data-presentation", "banner");
    await expect(page.locator("dialog:modal")).toHaveCount(0);
    expect(await prompt.evaluate((dialog) => dialog.contains(document.activeElement))).toBe(false);
    await expect(page.locator("#locale-announcer")).toHaveText("Use English?");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("看心里有数的价格");

    await page.locator("#amount").click();
    await expect(page.locator("#amount")).toBeFocused();
    await page.locator("#amount").fill("25");
    await expect(page.locator("[data-result-value]")).toHaveAttribute("data-raw-value", "175");
    await page.getByRole("button", { name: "Use English" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Know the price in your head");

    await page.reload();
    await expect(page.getByRole("dialog", { name: "Use English?" })).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Know the price in your head");
  });

  test("keeps recommending the language after saving currencies without choosing a language", async ({ page }) => {
    const prompt = page.getByRole("dialog", { name: "Use English?" });
    await expect(prompt).toBeVisible();
    await page.locator("#input-currency").selectOption("JPY");
    expect(JSON.parse((await readPreferences(page)) ?? "{}")).toEqual({
      inputCurrency: "JPY", targetCurrencies: [],
    });

    await page.reload();
    await expect(prompt).toBeVisible();
    await expect(page.locator("#input-currency")).toHaveValue("JPY");
  });

  test("keeps Simplified Chinese when the recommendation is dismissed", async ({ page }) => {
    await expect(page.getByRole("dialog", { name: "Use English?" })).toBeVisible();
    await page.getByRole("button", { name: "Keep 简体中文" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("看心里有数的价格");

    await page.reload();
    await expect(page.getByRole("dialog", { name: "Use English?" })).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("看心里有数的价格");
  });

  test("can dismiss the recommendation with Escape while typing", async ({ page }) => {
    await expect(page.getByRole("dialog", { name: "Use English?" })).toBeVisible();
    await page.locator("#amount").press("Escape");
    await expect(page.getByRole("dialog", { name: "Use English?" })).toBeHidden();
    await expect(page.locator("#amount")).toBeFocused();
    expect(JSON.parse((await readPreferences(page)) ?? "{}").locale).toBe("zh-CN");
  });
});

test("keeps the input and five home-currency results in the first mobile viewport", async ({
  page,
}, testInfo) => {
  test.skip(!testInfo.project.name.includes("mobile"));
  await page.setViewportSize({ width: 375, height: 667 });

  await page.getByRole("button", { name: "设置" }).click();
  for (const code of ["CNY", "JPY", "EUR", "GBP", "AUD"]) {
    await page.locator(`.currency-choice[data-currency="${code}"] input`).check();
  }
  await page.getByRole("button", { name: "保存设置" }).click();

  await expect(page.locator("#amount-form")).toHaveCSS("position", "fixed");
  await expect(page.locator("#result-list .result-card")).toHaveCount(5);
  await expect.poll(() => page.evaluate(() => {
    const bar = document.querySelector("#amount-form")!.getBoundingClientRect();
    const controls = [...document.querySelectorAll("#amount, #clear-amount, #input-currency")];
    const results = [...document.querySelectorAll("#result-list .result-card")];
    const inViewport = ({ top, right, bottom, left }: DOMRect) =>
      top >= 0 && right <= innerWidth && left >= 0 && bottom <= innerHeight;
    return {
      controlsVisible: controls.length === 3 && controls.every((control) => inViewport(control.getBoundingClientRect())),
      rowsAboveBar: results.every((row) => {
        const bounds = row.getBoundingClientRect();
        return inViewport(bounds) && bounds.bottom <= bar.top;
      }),
      observerMatches: document.documentElement.style.getPropertyValue("--mobile-bar-block-size") === `${Math.ceil(bar.height)}px`,
    };
  })).toEqual({ controlsVisible: true, rowsAboveBar: true, observerMatches: true });
});

test("uses a non-fixed amount bar at desktop width", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator("#amount-form")).not.toHaveCSS("position", "fixed");
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.style.getPropertyValue("--mobile-bar-block-size"),
  )).toBe("");
});
