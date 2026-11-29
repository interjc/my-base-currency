# Web API

两个端点只接受 `GET`。若请求带有 `Sec-Fetch-Site`，其值必须为 `same-origin`。缺少该头时，`Referer` 必须是与请求 URL 同源的有效 URL。若包含 `Origin`，该值必须与请求 URL 的源完全一致，`Origin: null` 会被拒绝。

页面注明汇率来源为 ExchangeRate-API，以满足开放端点的署名要求。完整数据表保存在服务端 KV 中，同源计算器只获取币种代码和当前换算所需的汇率，以减少再分发风险。

两个端点共用按客户端 IP 计算的限额，每 60 秒最多 60 次请求。限流用于增加批量抓取的成本，缺少限流绑定时请求仍可继续。要确认完全符合上游条款，仍需取得服务商的明确许可或选择允许该用途的付费方案。

## `GET /api/currencies`

返回支持的币种代码，按字母顺序排列，包含 USD。

```json
{
  "baseCode": "USD",
  "currencies": ["CNY", "JPY", "USD"],
  "sourceUpdatedAt": 1788220951,
  "cachedAt": 1788250000000,
  "cacheStatus": "hit"
}
```

## `GET /api/rates?symbols=CNY,JPY`

必须提供逗号分隔的 `symbols`。服务端去除每项首尾空白、转为大写并去重，且要求每项都是 3 位英文字母。最多可请求 6 个不同的非 USD 代码。响应始终包含 `USD: 1`，即使请求未指定 USD。有效但当前没有汇率的代码按字母顺序列在 `missing` 中。

```json
{
  "baseCode": "USD",
  "rates": {
    "USD": 1,
    "CNY": 6.73,
    "JPY": 159.78
  },
  "missing": [],
  "sourceUpdatedAt": 1788220951,
  "sourceNextUpdateAt": 1788307901,
  "cachedAt": 1788250000000,
  "cacheStatus": "hit"
}
```

## 缓存头与数据状态

`sourceUpdatedAt` 和 `sourceNextUpdateAt` 是 Unix 秒，`cachedAt` 是 Unix 毫秒。两个端点均使用相同的 KV 缓存和上游回退逻辑，`cacheStatus` 取值如下。

- `hit` 表示 KV 数据的缓存年龄大于等于 0 且小于 1 小时。
- `miss` 表示已从上游成功刷新。缓存年龄达到 1 小时、`cachedAt` 在未来、KV 读取失败或数据无效时，服务端会尝试刷新。
- `stale` 表示上游刷新失败，返回经验证且缓存年龄小于 48 小时的 KV 数据。若 `cachedAt` 在未来但偏差不超过 5 分钟，该数据也可在刷新失败时回退使用。客户端应根据 `cacheStatus` 标明数据状态。

`200` 响应包含 `Vary: Sec-Fetch-Site, Origin, Referer`。`hit` 和 `miss` 响应将距离 `cachedAt` 满 1 小时的剩余时间向下取整为秒，再限制在 0 至 300 秒之间。大于 0 时返回 `Cache-Control: private, max-age=<秒>`，等于 0 时返回 `Cache-Control: private, no-cache`。`stale` 响应使用 `Cache-Control: no-store`。

## 错误响应

所有错误响应均使用 `Cache-Control: no-store`。

| HTTP 状态 | JSON 响应字段 | 条件 |
| --- | --- | --- |
| `400` | `error: "invalid_symbols"`、`message` | `/api/rates` 的 `symbols` 缺失、为空、包含格式错误的代码，或超过 6 个不同的非 USD 代码 |
| `403` | `error: "forbidden"` | 请求未通过同源检查 |
| `405` | `error: "method_not_allowed"` | `HEAD`、`OPTIONS` 或其他非 `GET` 请求。响应包含 `Allow: GET` |
| `429` | `error: "rate_limited"` | 超过客户端限额。响应包含 `Retry-After: 60` |
| `503` | `error: "rates_unavailable"`、`message` | 上游请求失败（含无效响应），且 KV 无可用回退数据 |

用构建后的 Worker 验证 `OPTIONS` 响应。运行 `astro dev` 时，Vite 的 CORS 中间件会先处理 `OPTIONS` 并返回 `204`。

## 上游与 KV 校验

上游固定为 `https://open.er-api.com/v6/latest/USD`。服务端要求上游返回成功的 HTTP 状态、有效 JSON、`result === "success"` 和 `base_code === "USD"`。`Content-Length` 超过 1,000,000 字节时直接拒绝响应。否则按流读取正文并累计字节数，超过同一上限时取消读取。缺少正文也视为刷新失败。

上游汇率表和 KV 数据使用相同的校验规则。

- `rates` 必须是对象且包含有限正数 `CNY`。若提供 `USD`，值必须为 `1`。缺少 `USD` 时填入 `1`。
- 仅保留由 3 位大写字母组成的币种代码和有限正数汇率。重建返回的汇率表时也会丢弃未定义的顶层字段。若汇率表满足其他校验要求，个别无效的汇率项会在写入缓存前移除，其余有效汇率仍可缓存。
- `sourceUpdatedAt` 和 `sourceNextUpdateAt` 必须是整数 Unix 秒。前者最早为 `946684800`（2000-01-01 UTC），最晚为当前时间后 7 天。后者不得早于前者，且最多相差 30 天。端点值均包含在内。
- KV 的 `baseCode` 必须为 `USD`，`cachedAt` 必须为毫秒时间戳，范围为 `946684800000` 至当前时间后 5 分钟，包含端点。

无效的上游响应不会写入 KV。无效的 KV 数据视为未命中。KV 写入失败时，仍返回已成功刷新的汇率表。

浏览器不得直接请求上游地址。
