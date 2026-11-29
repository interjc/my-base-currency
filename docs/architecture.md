# 架构

## Workspace

```text
my-base-currency
├── apps
│   └── web          Astro 7 + Cloudflare Workers（当前 MVP）
├── docs             产品和工程文档
├── scripts/web      统一的开发、测试、构建、部署入口
└── .agents/skills   项目知识沉淀
```

未来新增：

- `apps/server`：Hono API，用于账户、同步、OCR 编排、预算/账本等跨端能力。
- `apps/mobile`：Expo 客户端，复用服务端 API 契约与可抽取的领域类型。

在这些能力真正出现前，不创建空 workspace，也不让 Hono 或 Expo 依赖进入 `apps/web`。

## MVP 数据流

```text
浏览器计算器
  ├─ GET /api/currencies → 币种代码列表
  └─ GET /api/rates?symbols=… → USD 与请求的汇率子集
       两个端点共享 Cloudflare Worker 的取数路径
           ├─ KV 新鲜 → 使用完整表生成端点响应
           └─ KV 未命中或过期 → open.er-api.com
                                ├─ 校验成功 → 写入完整表并生成响应
                                └─ 请求失败 → 使用保留的旧表或返回 503
```

页面启动时并行请求币种代码列表，以及输入币种和有效目标币种的汇率。币种列表供设置和添加本位币使用。汇率按代码存入内存中的 Map，浏览器据此用 USD 基准完成换算。

```text
targetAmount = inputAmount / rates[inputCurrency] * rates[targetCurrency]
```

换币或新增本位币时，按需请求尚未加载的汇率。定时刷新、页面重新可见时的到期检查和失败后的自动重试，均按当前币种选择重新请求。币种列表随汇率刷新，最多每小时自动请求一次。

## 缓存策略

- KV key：`rates:usd:v1`。
- 新鲜窗口：1 小时，以 Worker 实际抓取时间为准。
- 保留窗口：48 小时，只为上游故障提供 stale fallback，不改变 1 小时刷新规则。
- KV 是最终一致的，多边缘节点在更新交界处短时间看见不同版本是可接受的；汇率换算不需要强一致协调。
- API 响应同时提供缓存状态与数据更新时间，客户端不能把旧数据冒充实时数据。

## 边界

- `src/lib/currency.ts`：运行时无关的币种与换算逻辑。
- `src/lib/server/rates.ts`：上游校验、KV 缓存和故障回退。
- `src/pages/api/currencies.ts` 和 `src/pages/api/rates.ts`：同源检查、币种列表、汇率子集和 HTTP 响应。
- `src/scripts/calculator.ts`：DOM 状态、localStorage 偏好、即时渲染。
- `src/scripts/rates-client.ts`：汇率内存缓存、按需请求和后台刷新。

这条边界使纯计算和缓存策略可单元测试，同时避免浏览器代码引用 Cloudflare API。
