# Web API

## `GET /api/rates`

返回供浏览器换算使用的 USD 基准汇率表。

### 成功响应

```json
{
  "baseCode": "USD",
  "rates": {
    "USD": 1,
    "CNY": 6.73,
    "JPY": 159.78
  },
  "sourceUpdatedAt": 1788220951,
  "sourceNextUpdateAt": 1788307901,
  "cachedAt": 1788250000000,
  "cacheStatus": "hit"
}
```

`cacheStatus` 取值：

- `hit` 表示 KV 数据的缓存年龄大于等于 0 且小于 1 小时。
- `miss` 表示已从上游成功刷新。缓存年龄达到 1 小时、`cachedAt` 在未来、KV 读取失败或数据无效时，服务端会尝试刷新。
- `stale` 表示上游刷新失败，返回经验证且缓存年龄小于 48 小时的 KV 数据。若 `cachedAt` 在未来但偏差不超过 5 分钟，该数据也可在刷新失败时回退使用。客户端应根据 `cacheStatus` 标明数据状态。

`hit` 和 `miss` 响应将距离 `cachedAt` 满 1 小时的剩余时间向下取整为秒，再限制在 0 至 300 秒之间。大于 0 时返回 `Cache-Control: public, max-age=<秒>, s-maxage=<秒>`，等于 0 时返回 `Cache-Control: no-cache`。`stale` 响应使用 `Cache-Control: no-store`。

### 错误响应

```json
{
  "error": "rates_unavailable",
  "message": "Exchange rates are temporarily unavailable."
}
```

当上游请求失败且 KV 无可用回退数据时返回 `503`，并使用 `Cache-Control: no-store`。无效 JSON 或未通过校验的上游响应也视为刷新失败。

## 上游与 KV 校验

上游固定为 `https://open.er-api.com/v6/latest/USD`。服务端要求上游返回成功的 HTTP 状态、有效 JSON、`result === "success"` 和 `base_code === "USD"`。`Content-Length` 超过 1,000,000 字节时直接拒绝响应。否则按流读取正文并累计字节数，超过同一上限时取消读取。缺少正文也视为刷新失败。

上游汇率表和 KV 数据使用相同的校验规则。

- `rates` 必须是对象且包含有限正数 `CNY`。若提供 `USD`，值必须为 `1`。缺少 `USD` 时填入 `1`。
- 仅保留由 3 位大写字母组成的币种代码和有限正数汇率。重建返回的汇率表时也会丢弃未定义的顶层字段。若汇率表满足其他校验要求，个别无效的汇率项会在写入缓存前移除，其余有效汇率仍可缓存。
- `sourceUpdatedAt` 和 `sourceNextUpdateAt` 必须是整数 Unix 秒。前者最早为 `946684800`（2000-01-01 UTC），最晚为当前时间后 7 天。后者不得早于前者，且最多相差 30 天。端点值均包含在内。
- KV 的 `baseCode` 必须为 `USD`，`cachedAt` 必须为毫秒时间戳，范围为 `946684800000` 至当前时间后 5 分钟，包含端点。

无效的上游响应不会写入 KV。无效的 KV 数据视为未命中。KV 写入失败时，仍返回已成功刷新的汇率表。

浏览器不得直接请求上游地址。
