# 小红书小程序可行性调研

## 结论先行

- 小红书有面向第三方开发者的小程序开放平台。公开规范接受在中国境内登记的企业、个体工商户等有证照主体。新增小程序须完成主体认证、类目和资质审核、小程序备案及版本审核。
- Base Money 的主要上线门槛是类目。公开服务类目表未列出汇率换算或通用计算器，平台 FAQ 说明表外通用类目需要对接人申请开白。是否接受纯换算、是否需要金融相关资质或前置审批，均未核实。
- 类目确认后，首版建议做原生小程序，复用币种和换算逻辑，继续走自有汇率 API。小红书支持 `web-view`，但完整套壳能否过审未核实。Taro 和 uni-app 更适合已经决定同时做多个平台的情况。
- 现有 Worker 可作为 API 候选。生产域名能否通过平台校验、中国大陆用户能否稳定访问，以及上游数据授权是否覆盖现有接口，须分别确认。

查阅日期为 2026-11-29。以下「已核实」指公开资料明确记载或本次可直接验证的事实，「未核实」指公开资料不足或未通过当前主体、提审或真机验证。

## 入驻与审核

| 事项 | 公开规则与本项目的判断 |
| --- | --- |
| 平台与主体 | **已核实**。开放平台提供注册、开发和发布路径，支持自开发与服务商代开发。认证规范列出在中国境内登记的企业、个体工商户、政府机关、事业单位等主体，并对企业及个体工商户要求对应营业执照。无证照自然人不在该规范列出的入驻范围内，个体工商户属于有证照主体。企业或个体工商户还需准备相应负责人证件、认证公函等材料。见来源 1、2。 |
| 类目与资质 | **已核实**。公开服务类目表没有对应纯汇率换算、货币计算器的条目。FAQ 说明，表外的通用类目和电商类目须由平台对接人申请开白后添加。新版备案指引对互联网金融列有前置审批材料。**未核实**。本工具可选择的具体类目、能否取得开白、仅展示参考汇率是否触发金融信息服务或前置审批、主体经营范围应包括什么。交易费率表中的「金融」项也无法确认纯换算可以入驻。见来源 3、4、5。 |
| 小程序备案 | **已核实**。平台备案通知援引工信部信管〔2023〕105 号，要求新增小程序先备案，再发布和上架。指引列有平台初审、工信部短信核验和属地通信管理局审核。这里是小程序自身备案，服务器域名与 H5 站点的配置和备案要求另见下文。见来源 5。 |
| 版本审核 | **已核实**。主体认证后创建小程序，提交适用类目和资质并完成备案。代码通过 IDE 预览、上传后，可设体验版，在后台提交版本审核，审核通过后发布。平台介绍给出的发版审核参考时效为 3–5 个工作日，备案另有时效。见来源 1、6。 |
| 费用 | **已核实**。技术服务费规范针对通过小程序达成的交易，另有店铺保证金规范。沙箱说明以正式小程序专业号认证 600 元作对照，FAQ 也说明专业号开通收费。项目没有交易订单，按公开收费条款推断不会产生按单技术服务费。**未核实**。本项目是否必须开专业号、是否适用这笔费用或年审费、不交易是否仍有保证金或其他固定费用。见来源 3、7。 |

咨询平台时，应说明用户输入金额和币种，应用按带来源和更新时间的参考汇率计算结果，服务范围限于计算与展示。以功能实质询问可选类目及资质，使用「旅行购物估算」描述场景。

## 技术栈与运行限制

| 事项 | 公开规则与本项目的判断 |
| --- | --- |
| 原生框架与工具 | **已核实**。原生工程包含 `.xhsml` 模板、`.css` 样式、`.js` 逻辑与 `.json` 配置。与微信小程序的结构相似，渲染层和 JS 逻辑层分离，通过 `Page`、`setData` 和 `xhs.*` API 工作。官方 IDE 提供 macOS（Apple 芯片和 Intel）及 Windows（x64）版本，支持编译、模拟、扫码真机预览和上传。可将共享 TypeScript 编译成 JS。见来源 6、8。 |
| 跨平台 | **已核实**。小红书官方接入文档列出 Taro 的 `@tarojs/plugin-platform-xhs` 及 `xhs` 编译目标，还有 uni-app 的 `mp-xhs` 目标。Taro 和 uni-app 均有微信、支付宝构建目标。小红书文档对部分 uni-app 版本记录了补丁步骤。**未核实**。当前工具版本组合是否仍需补丁，以及本应用依赖的组件和 API 在三端的行为是否一致。见来源 9。 |
| 普通网络请求 | **已核实**。`xhs.request` 文档说明发起 HTTPS 请求，审核指引要求服务器域名使用 HTTPS 和合规证书，并称未配置服务器域名的请求会被拦截。FAQ 对线上普通请求则答「暂不需要配置业务域名」。两处使用的术语不同。**未核实**。本主体的线上请求是否须配置独立的服务器域名白名单，域名是否必须已有 ICP 备案、备案主体是否须与小程序一致。以后台校验及平台书面答复为准。见来源 3、10。 |
| 本地偏好 | **已核实**。官方提供 `xhs.setStorage`、`xhs.setStorageSync`、`xhs.getStorageSync` 等本地存储 API，可用于默认输入币种、目标列表与语言。**未核实**。单键及总存储容量。偏好数据很小，首版可直接验证保存、冷启动恢复、清除与异常回退。见来源 11。 |
| 代码包 | **已核实**。官方支持普通分包，并建议控制主包和资源体积。**未核实**。当前主包、单个分包及总包的硬性上限。首版避免打包大字体和图片，用实际 IDE 上传校验确认。见来源 12。 |
| `web-view` | **已核实**。官方提供内嵌网页组件，目标站点需要设置域名白名单。IDE 与真机的实现不同。**未核实**。业务域名的 ICP 和主体校验细节、当前主体的开通条件，以及计算器全功能由一个 H5 承载能否通过版本审核。见来源 10、13。 |

## 域名、汇率 API 与大陆可达性

- **已核实**。Cloudflare 支持将 Worker 绑定到自己控制的自定义域名并自动签发证书。`*.workers.dev` 属于 Cloudflare 管理的域，平台核验时能否登记该地址未核实。**判断**。若平台要求开发者自有且备案的域名，应使用可由运营主体办理备案的自有域名。自定义域名有机会满足控制权和 HTTPS 要求，实际备案接入、域名登记及通过审核仍需分别确认。见来源 14。
- **已核实**。Cloudflare China Network 是 Enterprise 客户单独订阅的服务，需要有效 ICP 备案或许可，并经合作方审核。Cloudflare 的产品清单列有 Workers 和 KV。**未核实**。现有账户和域名能否启用中国网络、该部署的实际执行位置，以及普通全球 Worker 域名从中国大陆各运营商访问的延迟和成功率。启用自定义域名本身不能验证这些条件。见来源 14、15。
- **已核实**。本次从调研环境请求 `open.er-api.com` 得到 USD 基准的成功响应。供应商文档说明免费端点通常每天更新一次，允许为换算使用而缓存，要求署名并禁止再分发。**未核实**。中国大陆后端直连上游的稳定性，供应商是否认可当前面向客户端返回完整汇率表的 `/api/rates` 形态，以及小程序内可接受的署名方式。缓存每小时刷新属于应用策略，界面应显示数据源更新时间。见来源 16。
- **判断**。先用大陆移动、电信、联通网络上的小红书真机验证候选 API 域名，并分开测后端到上游的链路。记录 DNS、HTTPS、首屏延迟、成功率，以及超时、旧数据回退和 503 重试。若自定义域名获批且实测达标，可沿用 Worker。若客户端到 Worker 的链路欠佳或域名无法满足平台要求，再用备案域名提供大陆 API 和缓存，由后端获取授权数据。只加转发层仍依赖它到 Worker 或上游的跨境链路，需单独测量。原生小程序始终从自有 API 取数。

## 分发与适用场景

- **已核实**。开放平台列有商家主页（最多三个入口）、笔记与 POI 相关入口、私信和群聊、侧边栏复访。平台介绍列出专业号和合作博主在笔记挂商品的流程，POI 入口须符合门店及服务规则。公开分享 API 支持站内分享及满足条件时分享到微信好友或朋友圈，另有小程序二维码和站外 URL Link。见来源 1、17。
- **已核实**。开发者协议提到小程序搜索，审核通过前用户无法搜索或添加。**未核实**。上线后纯工具在全站搜索的收录条件、关键词覆盖和排序，以及普通笔记能否直接挂无交易计算器、非商家主页能否展示本工具。见来源 6、17。
- **判断**。旅行攻略、海淘比价和海外购物晒单有现成的金额换算需求。适合用相关笔记验证用户是否会打开、完成一次换算并复访。若工具拿不到笔记挂载或主页入口，获客可能主要依赖分享和用户主动搜索，流量预期应据此调整。

## 迁移选项

下表按一名熟悉本项目的开发者估算。工时含实现和基础真机测试，主体办理、备案、审核等待及大陆托管另计。

| 方案 | 工作量 | 复用与取舍 |
| --- | --- | --- |
| A. `web-view` 承载现有 Astro 页面 | S，约 1–3 人日 | 最大程度保留页面、像素风和多语言。网站可继续使用同源 `/api/rates`。须先确认整页 H5 能提审及业务域名可配置，并在 iOS、Android 真机验证首屏、输入键盘、弹窗焦点和 H5 存储是否在复访时保留。网页的加载及 API 都依赖网络。 |
| B. 原生小程序 + 自有汇率 API | M，约 5–10 人日 | 复用 [currency.ts](../apps/web/src/lib/currency.ts) 的金额解析、USD 基准换算、币种与偏好校验。按原生组件重写页面和交互，[calculator.ts](../apps/web/src/scripts/calculator.ts) 中的 DOM、浏览器存储和格式化调用须适配。保留中文及现有翻译文案，检查真机的 `Intl` 支持，必要时提供币种名称回退。API 沿用 Worker 或采用实测合格的大陆端点。 |
| C. Taro 或 uni-app + 小红书、微信、支付宝 | L，约 10–20 人日 | 可共享新小程序 UI、领域逻辑及 API 客户端。现有 Astro 页面仍需用框架重写。各端独立做主体和类目确认、备案及提审，并验证组件、存储、分享、域名和包限制。已有多端发布目标时，更有机会回收工具链和维护成本。 |

B、C 均可沿用 [Web API 契约](api.md)。默认输入 USD，目标为空时用 CNY，最多保存五个不同目标币种。金额在设备上计算，偏好保存在设备本地。继续在服务端校验 USD 基准汇率，保持一小时新鲜窗口和 48 小时保留窗口，只有上游故障时才回退至保留期内的旧数据，并在端内标明缓存状态。小程序客户端放在独立应用中。

## 建议与下一步

1. 由项目所有者确认用哪个境内主体运营、是否承担认证和持续经营费用，并通过开放平台工单确认纯换算类目、开白路径及是否需要金融相关资质。若平台不能提供可申请的类目，暂停小红书端投入。
2. 由项目所有者确认汇率展示及数据使用授权，包括完整汇率表的接口返回、署名形式与可能的外链审核。必要时取得供应商书面授权或更换数据源。
3. 类目可行后，优先用方案 B 做最小体验版。先检查拟用域名能否登记，完成多运营商真机和后端出网测试，再补齐偏好、国际化和错误回退。若接入方要求大陆托管，或实测需要，项目所有者再决定备案接入及托管预算。
4. 起量方案以实际拿到的入口为准。先确认工具能否挂载到笔记或主页，再用少量旅行购物内容试用，观察打开量与复访。如果微信、支付宝也有明确上线需求，再用最小页面验证 Taro 或 uni-app 三端构建。

## 来源

以下为实际查阅的官方平台、框架或供应商资料，查阅日期均为 **2026-11-29**。工信部通知的备案要求以小红书备案通知所引内容核对。

1. 小红书开放平台入驻流程及入口介绍。[开放平台首页](https://miniapp.xiaohongshu.com/) · [小红书小程序介绍](https://miniapp.xiaohongshu.com/doc/DC137160)
2. 小红书主体类型、营业执照及认证材料。[小程序开放平台认证规范](https://miniapp.xiaohongshu.com/doc/DC356986)
3. 小红书关于类目开白、普通请求域名、专业号开通收费的说明。[常见问题](https://miniapp.xiaohongshu.com/doc/DC556847) · [咨询工单](https://miniapp.xiaohongshu.com/doc/DC733688)
4. 小红书公开类目与资质表，页面注明 2025-09-18 生效。[小红书小程序开放的服务类目细则](https://miniapp.xiaohongshu.com/doc/DC274768)
5. 小程序上线前备案及前置审批材料。[ICP备案说明通知](https://miniapp.xiaohongshu.com/doc/DC216539) · [ICP备案操作指引（新流程）](https://miniapp.xiaohongshu.com/doc/DC379953)
6. 开发、审核、发布流程及搜索相关条款。[快速开始](https://miniapp.xiaohongshu.com/doc/DC611695) · [小程序协同工作和发布](https://miniapp.xiaohongshu.com/doc/DC980658) · [开发者服务协议](https://miniapp.xiaohongshu.com/doc/DC638403)
7. 交易服务费、店铺保证金及沙箱和正式专业号收费的区别。[技术服务费管理规范](https://miniapp.xiaohongshu.com/doc/DC134211) · [店铺保证金管理规范](https://miniapp.xiaohongshu.com/doc/DC415933) · [沙箱整体介绍](https://miniapp.xiaohongshu.com/doc/DC204112)
8. 原生文件、运行环境及下载。[小程序代码构成](https://miniapp.xiaohongshu.com/doc/DC451266) · [小程序宿主环境](https://miniapp.xiaohongshu.com/doc/DC935685) · [IDE 更新日志与下载](https://miniapp.xiaohongshu.com/doc/DC810685)
9. 跨平台编译目标与集成。[小红书框架开发](https://miniapp.xiaohongshu.com/doc/DC598758) · [Taro 小红书插件](https://github.com/NervJS/taro-plugin-platform-xhs) · [Taro 小程序平台包](https://github.com/NervJS/taro/tree/main/packages) · [DCloud 平台标识](https://uniapp.dcloud.net.cn/tutorial/platform.html)
10. 线上请求与审核要求。[xhs.request](https://miniapp.xiaohongshu.com/doc/DC828470) · [常见拒绝情形](https://miniapp.xiaohongshu.com/doc/DC312529)
11. 客户端本地存储。[xhs.setStorage](https://miniapp.xiaohongshu.com/doc/DC601578) · [xhs.setStorageSync](https://miniapp.xiaohongshu.com/doc/DC117993) · [xhs.getStorageSync](https://miniapp.xiaohongshu.com/doc/DC869030)
12. 分包与体积管理。[普通分包](https://miniapp.xiaohongshu.com/doc/DC823161) · [代码包体积优化](https://miniapp.xiaohongshu.com/doc/DC956174)
13. 网页容器与白名单。[web-view](https://miniapp.xiaohongshu.com/doc/DC871037)
14. Cloudflare Workers 域名规则，查阅官方文档仓库。[workers.dev](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/workers/configuration/routing/workers-dev.mdx) · [Custom Domains](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/workers/configuration/routing/custom-domains.mdx)
15. Cloudflare 中国网络订阅、ICP 和产品范围，查阅官方文档仓库。[China Network](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/china-network/index.mdx) · [Available products](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/china-network/reference/available-products.mdx) · [Global Acceleration](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/china-network/concepts/global-acceleration.mdx)
16. 供应商开放端点、更新频率、署名及授权要求。[Open Access API](https://www.exchangerate-api.com/docs/free) · [Terms of Use](https://www.exchangerate-api.com/terms) · [USD 端点](https://open.er-api.com/v6/latest/USD)
17. 小红书分享和站外启动能力。[小红书小程序介绍](https://miniapp.xiaohongshu.com/doc/DC137160) · [分享](https://miniapp.xiaohongshu.com/doc/DC382121) · [转发](https://miniapp.xiaohongshu.com/doc/DC835356) · [URL Link](https://miniapp.xiaohongshu.com/doc/DC274658) · [小程序二维码](https://miniapp.xiaohongshu.com/doc/DC974389)
