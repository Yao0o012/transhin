# 系统架构

本文描述 v0.3.0 本地加载版。先读[术语表](../GLOSSARY.md)，划词、动态正文与调度细节见[翻译引擎](architecture/translation-engine.md)。本版实测范围见[验收记录](acceptance-v0.3.0.md)，后续规划见[路线图](../ROADMAP.md)。

## 一次翻译经过哪些地方

```mermaid
flowchart LR
    O["独立设置页"] -->|"配置、模型列表、试译"| B["扩展后台"]
    C["Chrome 快捷键与右键菜单"] -->|"命令与来源标签页"| B
    P["工具栏面板"] -->|"读取脱敏模型目录与规则摘要"| B
    P -->|"向当前文档发命令"| R["内容脚本、整页任务与划词浮窗"]
    R -->|"进度"| P
    R <-->|"提取正文，插入或移除译文"| D["主文档"]
    R <-->|"模型与规则引用、目标语言、段落或选区与结果"| B
    B <-->|"凭据、默认项、提示词与术语表"| L["扩展本地存储"]
    B <-->|"按配置版本共享限制"| S["扩展会话存储"]
    B <-->|"直接发起模型请求"| M["用户指定的模型服务"]
```

### 入口与职责

| 入口 | 主要模块 | 接手时应知道的约束 |
| --- | --- | --- |
| [工具栏面板](../entrypoints/popup/main.tsx) | [页面选择](../ui/ReadingPanel.tsx)、[任务控制](../ui/TaskControls.tsx) | React 根据当前标签页建立文档连接。打开面板可以安装监听器，只有显式启动整页任务才扫描全文。面板关闭不销毁任务。 |
| [独立设置页](../entrypoints/options/main.tsx) | [模型编辑器](../ui/Models.tsx)、[偏好](../ui/preferences.tsx)、[提示词](../ui/Prompts.tsx)、[用户术语表](../ui/Glossary.tsx) | 持久配置、获取列表与固定短句试译彼此独立。切换语言或外观不改变网页。 |
| [内容脚本](../entrypoints/reader.ts) | [任务](../translation/task.ts)、[阅读单元](../translation/document.ts) | 当前文档持有页面选择、任务、队列和插入节点。重复注入用同一隔离环境中的标记避免重复注册。 |
| [整页快捷键](../translation/commands.ts) | [文档连接](../translation/reader.ts)、[页面选择](../ui/ReadingPanel.tsx) | 自 v0.2.0 起，Chrome 命令使用触发时的活动标签页。已有任务直接恢复。新任务需有可确认的偏好、有效模型及服务访问权，缺失时通过面板引导修复，不重放。 |
| [划词快捷键与右键菜单](../entrypoints/background.ts) | [文档连接](../translation/reader.ts)、[选区校验](../selection/reader.ts) | 通过临时访问连接触发时的顶层文档，按文章编号发送 `translate-selection`。菜单文字只用于核对选区是否改变，模型输入取自文档内通过检查的实际选区。 |
| [后台入口](../entrypoints/background.ts) | [模型目录](../models/service.ts)、[翻译请求](../translation/service.ts)、[传输](../models/transport.ts) | 校验发送方，按模型配置找到凭据和请求地址。标签页激活时只唤醒已有脚本，复核该文档访问权。 |

构建使用 Manifest V3、WXT、TypeScript、React 与 Tailwind CSS。网页部分用原生 DOM。[WXT 配置](../wxt.config.ts)定义权限、图标生成和打包许可。[工程配置](../package.json)定义 Node.js、pnpm 和可执行命令。

## 消息与生命周期

接口定义见 [translation/protocol.ts](../translation/protocol.ts) 和 [models/profile.ts](../models/profile.ts)。[扩展页识别](../extension-page.ts)核对扩展 ID、主框架和页面地址，模型、提示词和术语服务分别判断该页可以读取的字段和允许的操作。

[文档连接](../translation/reader.ts)先按触发时的标签页 ID 重新向 Chrome 查询，确认仍是同一窗口的活动页、地址未变。这样新无痕窗口的首次命令也能在浏览器应用临时访问后再检查文档。注入前核对地址和文档开始时间，后续命令绑定顶层文档与文章，拒绝转交给新页面。

| 通道 | 方向与用途 | 收到消息后 |
| --- | --- | --- |
| `model.*` | 面板或设置页 → 后台，单次消息 | 两者可 `model.read`。仅设置页可 `save`、`delete`、`default`、`list`、`test`。后台检查扩展 ID、页面地址和主框架。 |
| `model.test`（v0.4.0 开发版） | 设置页 ↔ 后台，每次试译单独连接 | 核对保存的配置与修订号。等待并发名额时回传 `waiting`，关闭试译界面后断开连接，撤回排队或中止传输。 |
| `status`、`choose`、`start`、`retranslate`、`restore` | 面板或后台 → 当前文档 | 核对活动标签页的顶层文档，按 `tabId + documentId` 注入 `reader.js` 并发送后续命令。自 v0.2.0 起，`status` 还返回文档内的文章编号 `articleId`。后续命令携带此编号，避免服务授权期间换文章后误发。 |
| `page.verify` | 顶层文档 → 后台 | 面板取得服务许可或整页快捷键发起任务后，后台核对原文档的网页访问、活动标签页、当前有效选择及服务许可。文档再次检查文章编号和临时选择，通过后才创建或替换任务。 |
| `translate-selection` | 后台 → 顶层文档 | 按当前文章编号交给[划词入口](../selection/reader.ts)复核实时选区。网页小按钮从本地进入同一路径。菜单文本不作为模型输入。 |
| `batch.limits` | 内容脚本 → 后台 | 每次整页选批读取批量和并发上限，复核发送消息的顶层文档。文档据此控制本页预取，实际发送的共享名额由后台分配。 |
| `selection.settings` | 内容脚本 → 后台 | 返回本次划词的无密钥模型引用、目标语言、适用术语版本、界面语言和外观。短语与句段增加共用状态、风格和适用提示词引用。尚未迁移时提示打开扩展页。 |
| `prompt.summary` | 面板或设置页 → 后台 | 读取默认提示词摘要，按需取得选择列表，不含正文。 |
| `prompt.*`、`glossary.*` 的目录读写 | 设置页 → 后台 | 受信任的设置页管理全文。保存、删除或设置默认项时在锁内重读和核对版本。 |
| `glossary.summary` | 面板或设置页 → 后台 | 返回适用目标语言的词条数和版本，包括所有语言的保留原文项。面板不读取词条正文。 |
| `rules.changed`、`rules.check` | 后台 ↔ 已启用的主文档 | 存储变化后只通知文档复核。当前任务和在途划词各自提交原有目标、术语版本和适用提示词引用，后台只返回是否仍有效。 |
| `progress:<articleId>` | 面板 ↔ 当前文章，面板存活期间的连接 | 重开面板时立即发布现有任务进度。反向传递 `pause`、`resume`、`cancel`。换文章时断开旧连接，仍打开的面板重新读取状态。 |
| `translation` | 内容脚本 ↔ 后台，每次请求新建一个连接 | 要求同扩展、HTTP(S) 顶层文档和有效标签页。后台按配置版本、权限、限流和激活状态判断。划词排队时回传 `waiting`。实际发送前，沿本次连接回传 `verify`，原文档用 `confirmed` 确认本次输入。断开连接触发中止。 |
| `account.stop` | 后台 → 已有内容脚本 | 只携带配置标识、修订号、错误类别和是否来自本页整页翻译。相同版本停止后续请求，原请求所在页按直接响应统计失败段落。不会为此注入新文档。 |
| `access.removed` | 后台 → 已连接的主文档 | 收到 Chrome 撤权事件时按主机停止对应的划词和整页请求，包括稳定等待与退避。后续授权不会重启旧操作。 |
| `activate`、`page.access` | 后台 ↔ 已启用的顶层文档 | 标签页激活时复核网页访问权。等待正文稳定、排队、退避和请求在途期间也约每秒检查一次，后台标签页的实际间隔可能更长。明确拒绝立即停用，后台重启导致无答复时仅重查一次，仍无答复就停用。后台按发送方的标签页和文档标识执行无数据脚本，成功后唤醒队列，仍尊重手动暂停和取消。 |
| `page.blocked` | 后台 → 指定文档 | 每次翻译派发前和收到译文后重做上述检查。若 Chrome 已禁止访问，该次请求不发送，通知文档停止观察、断开请求并撤下划词入口。新的主动调用通过检查后可再次启用。 |

文档里的 `PageChoice` 仅保存读者临时指定的字段。启动时从页面选择和全局默认值算出 `PageSelection`，固定模型引用、目标语言、风格、提示词引用和适用术语版本。整页与划词独立持有各自发起时的参数，划词不进入整页队列。整页处理完当前正文后仍等待新内容。可在等待、暂停或取消后恢复原文。详情见 [ADR 0003](adr/0003-document-task.md)。

## 状态存在哪里

| 位置 | 内容与寿命 | 变更时注意 |
| --- | --- | --- |
| `chrome.storage.local` 的 `models` | 持久模型目录，含配置 ID、名称、供应商、基础地址、密钥、模型 ID、修订号与可选默认 ID | 读取前设为 `TRUSTED_CONTEXTS`。用名为 `catalog` 的 Web Lock 串行保存、删除、设默认。读回目录剔除密钥，只给出 `hasKey`。 |
| `chrome.storage.local` 的 `interfaceLanguage`、`theme`、`target`（v0.2.0） | 偏好跨重启保留。首版在扩展页面 `localStorage` 保存这三项 | [面板或设置页](../ui/preferences.tsx)首次读取时通过 `preferences` Web Lock 串行迁移，后续只写改动的字段。页面监听存储和浏览器语言变化。后台通过 [loadPreferences](../preferences.ts) 读取同一份偏好，未确认旧值时应提示先打开扩展页。 |
| `chrome.storage.local` 的 `batchParagraphs`、`batchCodePoints` | [批量设置](../ui/BatchSettings.tsx)保存每批段数和原文 Unicode 码点上限 | [读取与校验](../translation/batch.ts)缺省为 10 和 2,000，调低同时约束上下文组和批次。 |
| `chrome.storage.local` 的 `selectionProfileId`（v0.2.0） | 「高级设置 → 划词模型」指定的配置标识。空字符串或升级前尚无此项时与整页共用 | [面板与设置](../ui/SelectionSummary.tsx)和[后台](../selection/settings.ts)共用[选择规则](../preferences.ts)。先确定配置标识，再查找账户。显式引用已删除的配置时保留失效状态，等用户重选。 |
| `chrome.storage.local` 的 `defaultStyle` | 风格标识及偏好修订号，缺省为通用翻译 | [风格选择](../translation/styles.ts)与其他偏好共用 `preferences` 锁。修订号防止并发覆盖。已启动的翻译固定风格，改选只影响下一次操作。 |
| `chrome.storage.local` 的 `promptCatalog`、`glossary`、`glossaryRevisions` | 提示词和默认引用、术语表、各语言和通用范围的修订计数 | 分别在受信任上下文读写，缺省无提示词、无词条。模型、提示词和词条的修订彼此独立。 |
| `chrome.storage.session` | [调用限制](../models/availability.ts)按 `restriction:<id>:<revision>` 保存，跨同一会话内的标签页共享 | 硬停止和限流截止时间可同时存在。对应锁保护限制合并。 |
| `chrome.storage.local` 的 `cloudConcurrency`、`localConcurrency`（v0.4.0 开发版） | [并发设置](../ui/ConcurrencySettings.tsx)分别保存 1–8 路，云端默认 3 路、本机默认 1 路 | [后台](../entrypoints/background.ts)监听变更，更新等待队列的上限。上调后用 `activate` 唤醒活动标签页已注入的主文档，仍由原文档核对权限和任务状态。 |
| 扩展后台内存（v0.4.0 开发版） | [翻译并发](../models/concurrency.ts)按配置 ID 和修订号维护在途数及等待队列 | 各窗口、标签页和翻译入口共用。传输结束或撤回后释放。后台重启后的校对与恢复属于 [#83](specs/v0.4.0-tickets.md)。 |
| 当前文档内存及网页 | 页面临时配置、整页任务、选区、所在句、占位内容、失败提示与译文 | 取消释放整页去重数据，保留已显示译文。恢复还会关闭划词并清除生成物，保留文档的临时选择。新文档重新初始化，任务内去重随任务结束。 |
| `chrome.storage.local.cacheEnabled`、`chrome.storage.session.cacheAction`（v0.4.0 开发版） | 缓存开关跨重启保留，缺省开启。会话只记最近一次开关、清空结果或读写错误的状态码 | [设置页](../ui/CacheSettings.tsx)收到无正文的 `cache.changed` 后重读摘要，丢弃过时响应。数据库不可用时仍可关闭缓存，未知占用不显示为零。 |
| 普通窗口的扩展 IndexedDB（v0.4.0 开发版） | [本地缓存](../cache/database.ts)保存摘要、版本、已接收译文及计量信息 | 由后台访问。设置页通过 [cache.*](../cache/service.ts) 读取摘要、切换开关或确认清空。内容脚本不能按键查询或枚举。无痕跳过。 |

[缓存服务](../cache/service.ts)串行执行开关和清空，查询用量时不占设置锁。关闭或确认清空成功会中止上一轮的读写，让等候缓存的任务按正常权限、账户限制和额度处理未命中。重新开启也不能使旧回执重新有效。写入失败只提示检查存储，保留已显示的译文，不再发起模型请求。见[跨窗口及故障测试](../tests/e2e/cache-control.spec.ts)。

首个模型配置成为默认。删除默认项后不自动选另一付费服务。仅改名称保留修订号，供应商、模型 ID、规范化地址或密钥变化时增加修订号。旧任务后续请求遇到引用不匹配会停止，读者可以确认重译。旧响应只能更新旧版本的限制。见[修复对照](reviews/v0.1.0.md#修复对照)。

### 提示词与入口

[设置页](../ui/Prompts.tsx)通过 `prompt.read`、`prompt.save`、`prompt.default` 和 `prompt.delete` 管理本机目录。[后台](../prompts/service.ts)核对扩展 ID、页面与主框架，在 `prompts` 锁内更新受信任的 `chrome.storage.local.promptCatalog`。记录的 `version` 用于核对编辑版本，`revision` 仅在正文变化时递增。删除默认记录与清除默认引用同时写入。

[面板](../ui/ReadingPanel.tsx)通过 `prompt.summary` 读取默认项的名称、标识和正文修订号。选择器用 `includeChoices: true` 同时获取各选项的这三个字段。面板与整页快捷键共用 [pageRules](../translation/protocol.ts) 逐字段解析。未指定的字段跟随全局，`promptId` 为 `null` 时停用，为字符串时按标识查找，找不到则引导重选。恢复原文和同文档换文章保留临时选择，确认重译才替换当前任务。

整页任务只收到启用项的标识与正文修订号。派发时后台按这两个字段查找原正文，无法核对时停止派发。启用时只将该正文作为用户消息中的 `prompt` 字段传给模型，固定系统指令限定它只用于调整表达。划词直译只有在与整页共用模型时才使用提示词。指定划词模型后，即使选中同一份配置也不附带提示词。单词释义、模型列表和试译均不带这些写作要求。

### 术语版本与规则变更

[术语服务](../glossary/service.ts)在 `glossary` 锁内一次写入词条和 `glossaryRevisions`。每个目标语言及所有语言通用项分别计数。词条变更目标时同时更新原、新适用范围。即使最后一条也被删除，仍保留对应计数，避免旧操作重新生效。[后台](../translation/rules.ts)按持久化版本核对，不依赖常驻内存。

[派发流程](../translation/service.ts)加载规则时核对版本，重新检查网页访问后再次核对活动页、模型和规则，再查账户限制与服务权限。查词和选区直译还会复核当前选择。[传输模块](../models/transport.ts)在检查服务主机权限后、发起网络请求前，经[独立连接](../translation/client.ts)要求原文档确认。整页复核当前分组、版本和可读性，划词复核本次选区。未获确认不发送，整页撤回后重新调度，不扣自动重试次数。收到响应后重新核对文档访问及规则。保存新规则会通知已启用的文档，适用版本变化会停止依赖旧值的请求、退避和重试，暂停或等待中的任务也要检查。保留已显示译文，须由读者重新发起。

### 多页编辑

[用户术语表](../ui/Glossary.tsx)和[提示词](../ui/Prompts.tsx)通过[共用编辑器逻辑](../ui/useCatalogEditor.ts)在首次读取前开始监听对应的本地存储项。保存后由存储事件更新各页列表，避免较迟返回的旧目录覆盖新列表。[规则摘要](../ui/useRuleSummaries.ts)也只使用最近一次读取的结果，切换目标时不展示旧目标的词条数。每个编辑页单独保留草稿和打开记录时的版本。后台分别在 [glossary](../glossary/service.ts) 和 [prompts](../prompts/service.ts) 锁内重读最新记录，核对标识、版本和重复项，再写回。冲突和写入失败均保留输入。将过期草稿转为新建时只移除旧引用，再次保存才会写入。

## 模型接入

[供应商预设](../models/providers.ts)给出 OpenAI、DeepSeek、Gemini、通义千问和自定义入口。Ollama 或 LM Studio 可通过自定义回环地址接入。具体供应商是否可用需以真实服务联调为准。

- **模型列表**通常以 GET 请求基础地址下的 `/models`，从 `data[].id` 读出模型 ID。命中 `usesModelStudio` 指定的通义千问主机和路径时，按同源 `/api/v1/models` 分页读取 `output.models[].model`。列表读取失败仍可手填。
- **试译**使用已保存且修订号匹配的配置，固定把 “Good morning.” 译成简体中文。试译无需网页正文。模型列表不可读仍可能试译成功。
- **网页翻译**与试译共用非流式 POST `/chat/completions`。后台设置模型 ID 和消息，读取第一条结果。整页按段落 ID 对齐，划词按操作 ID 与模式校验。详见[请求与返回校验](architecture/translation-engine.md#请求与返回校验)。
- **数据流**只允许选定服务同源地址，远程 HTTPS，回环可用 HTTP。权限、日志、凭据和网页可见性见[数据处理说明](PRIVACY.md)。

## v0.4.0 开发中的翻译用量

[#62](specs/v0.4.0-tickets.md) 在[传输层](../models/transport.ts)解析服务响应后、校验译文前[提取用量](../usage/tokens.ts)。[后台](../usage/service.ts)在预留前向原文档复核文章编号，等候文档回复时不持有用量锁。服务已报告的用量不受该次译文能否显示影响。离开文章后清除对应的会话计数，结算时不会为它重建记录。

[#75](specs/v0.4.0-tickets.md) 在发送前按完整 `messages` 数组的紧凑 JSON 估算输入，输出先按相同数量预估。已发送的请求优先采用能安全相加的服务分项，或从可靠总数补出差值。只有可靠总数时列为未拆分。无法确定的分项按估算补齐，收到文本时用未经裁剪的 `choices[0].message.content` 估算输出。两种估算都用 UTF-8 字节数除以 3 向上取整。断开或超时后仍结算当前尝试。汇总中保留输入和输出各自的估算小计，按发送前预估结算输出时另做标记。

[#77](specs/v0.4.0-tickets.md) 在整页请求获得并发名额后，在同一把用量锁内读取[两项上限](../usage/limits.ts)、已用与在途预留。两项都允许才写入一条预留，记录随机标识、数值、日期、窗口类型和临时文章标识。最终权限检查或原文确认未通过时释放。已发调用按各自的标识用结算值替换预留。[面板](../ui/UsageSummary.tsx)分列已用、预留、上限与可用量，已用超出上限时显示差额。

[#78](specs/v0.4.0-tickets.md) 将同一预留流程用于划词和试译。划词、整页及重译共用原文章与当日的余额。试译使用固定示例，只预留每日额度。拿不到预留时，[划词浮窗](../selection/reader.ts)提示单页、每日或两项受限，[试译结果](../ui/Models.tsx)提示每日受限。读者主动重试后再校验。模型账户的停止记录和等待期限仍单独生效。

[#79](specs/v0.4.0-tickets.md) 区分已用额度不足和其他请求的临时预留。若单看已用量仍能满足两项上限，整页请求在用量锁内登记对相关预留的监听，归还并发名额，面板显示「等待用量结算」。相关预留结算或撤回后，[原文档](../translation/task.ts)重新选择可派发的批次，重核最新额度和请求内容。等待不消耗重试次数，取消会结束监听。划词和试译仍需读者重新发起。[多窗口及单页竞争测试](../tests/e2e/quota-competition.spec.ts)核对模型实收、并发峰值、用量和任务控制。

[#81](specs/v0.4.0-tickets.md) 由后台按[本机日历](../usage/calendar.ts)计算今日和下一次零点，读取、预留和结算时重新核对。最终权限和原文检查如果跨日，传输层在交给 `fetch` 前退回原预留，按新日重新核对。请求及交付结果按发送日统计，完全本地完成的操作按接收日统计。跨日不清除在读文章的用量和预留。受每日预留影响的等待任务到零点会重新核对资格，已经额度暂停的任务仍需读者主动继续。操作面板和设置页保持打开时，也会在零点和重新聚焦时更新摘要。见[跨日和后台重启验证](../tests/e2e/usage-midnight.spec.ts)。

[#82](specs/v0.4.0-tickets.md) 以交给 `fetch` 的翻译请求为一次实发。每次自动或手动重试单独预留，已发但尚未结束的请求增加调用次数，Token 仍列在预留中。取消或超时会释放名额，未发全退，已发按服务报告或估算结算。浏览器已缓冲的响应若稍后才解码，仍可核对的可靠用量只按差额修正原发送日和仍存活的原文章，旧译文不交付。校正随原调用的后台回调处理，无逐请求历史。Chromium 在一次 `fetch` 内可能自行重发，扩展无法据此推算实际账单。见[中断与跨文章校正](../tests/e2e/usage-interruption.spec.ts)及[重复结束通知](../models/concurrency.test.ts)。

- 普通窗口的当日合计保存在受信任的扩展本地存储。无痕当日合计和各页临时用量保存在扩展会话存储。文章编号随换文变化，离开文章和关页会清理对应计数。持久统计不保留逐页标识、网址、正文或模型输出。
- [划词和试译](../tests/e2e/usage-actions.spec.ts)与整页共用传输层的计量。每次实际发送的请求结算一次，包含失败和重试。划词累计到发起文档的本篇文章和今日。浮窗校验原选区、还原命令并显示结果后才在原连接上确认操作标识，成功次数按整次选区计。纯本地的划词结果也需确认。试译只增加当日请求、试译次数和 Token，获取模型列表不接入翻译计量。
- [操作面板和设置页](../ui/UsageSummary.tsx)通过 `usage.read` 读取。设置页只读当日汇总。面板通过 Chrome 获取所在窗口，后台核对该窗口的活动标签页与文档后读取本页用量。文档通过 `usage.leave` 通知后台离开文章，不会收到汇总。
- [浏览器测试](../tests/e2e/usage.spec.ts)覆盖服务返回、换文、窗口隔离与浏览器重启。[数值边界测试](../usage/tokens.test.ts)核对未拆分总数、差值、冲突和溢出。
- [估算测试](../usage/estimate.test.ts)覆盖缺项、非法值和预估回退。[浏览器复算](../tests/e2e/usage-estimate.spec.ts)以本机模拟服务的实际收件和原始输出核对面板、设置页、断开重试与统计留存。

### 后台中断和额度存储异常（#83）

普通窗口在[用量锁](../usage/service.ts)内把预留和按日汇总写入同一个扩展本地存储项。未结记录只含随机尝试标识、配置随机编号与修订号、日期、数量、试译标记和恢复所需的期限或数值。会话存储关联仍存活的文章，记录实发及尚未完成入账的数字。无痕用量不写入本地账本。

- 取得预留后先检查模型权限。通过后记录即将发送，再向原文档确认。交给 `fetch` 时计调用次数，用实发时间更新 25 秒期限。后台丢失时，文档不会自行重放。
- 读取摘要或派发时，后台先处理未结记录。确定未发的退回，可能已发的保留到原期限，再按预估输入和输出结清。[并发调度](../models/concurrency.ts)按配置修订号暂时保留相应名额，到期唤醒排队者。额度等待和打开的摘要也按原期限复核。
- 结算先在会话记录数值，再一次写入当日合计并移除本地预留，最后更新仍存活的文章并移除会话预留。若第二步已完成，恢复时只更新会话。存储异常时保留收到的译文，暂停无法可靠核算的新调用，提示统计可能不完整。恢复后继续会重新核对余额和原文。

[真实后台与浏览器重启测试](../tests/e2e/usage-recovery.spec.ts)使用合成页面和本机模拟服务，配合[受控时钟测试](../models/concurrency.test.ts)核对预留、结算、名额、跨日及故障时的发送次数。

## 修改入口

| 需求或故障 | 先查 | 回归方向 |
| --- | --- | --- |
| 规则的生效范围或版本异常 | `translation/protocol.ts`、`translation/rules.ts`、`selection/settings.ts` | C01–C07、C13、C14，区分任务快照和当前选择 |
| 同文错位、术语或格式异常 | `translation/context.ts`、`glossary/protect.ts`、`translation/formats.ts`、`translation/outputs.ts` | C08–C12、C15–C30，核对实发分组、逐项校验及恢复 |
| 增加模型、列表格式变化 | `models/providers.ts`、`models/transport.ts`、`ui/Models.tsx` | A02–A04，验证地址、鉴权、手填和权限拒绝 |
| 选区、释义或复制异常 | `selection/range.ts`、`word.ts`、`format.ts`、`view.ts` | B01–B12，比对上下文范围、浮窗失效和真实剪贴板 |
| 调序、等待或重绘不符 | `translation/viewport.ts`、`stability.ts`、`task.ts` | B13–B23，比对发送顺序、版本计数、去重和恢复 |
| 权限撤销、密钥或限流 | `entrypoints/background.ts`、`translation/service.ts`、`models/availability.ts` | B10、B24、B25，核对跨入口、服务、配置版本和窗口的边界 |
| 弹窗重开后进度丢失 | `entrypoints/reader.ts`、`ui/TaskControls.tsx`、`translation/protocol.ts` | A10、A12，确认连接对应同一文档 |
| 漏译、错位、隐藏内容外发 | `translation/document.ts`、`language.ts`、`response.ts` | A05–A09，同时检查外发请求和可见结果 |
| 换密钥后错误停用或误计费 | `models/service.ts`、`models/availability.ts`、`translation/service.ts` | A02、A10、A11，覆盖跨标签页和迟到响应 |

从[测试索引](TESTING.md)定位可执行用例。变更架构前先读[架构决策](README.md#架构决策)。
