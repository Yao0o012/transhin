# 测试与验收指南

对照 [v0.4.0 规格 D01–D42](specs/v0.4.0.md#v040-验收清单)与[本版验收](acceptance-v0.4.0.md)。同时回归 [C01–C32](specs/v0.3.0.md)、[B01–B25](specs/v0.2.0.md)、[A01–A13](specs/v0.1.0.md)。112 项验收场景与自动化用例是不同口径。按[任务与用户故事](specs/v0.4.0-tickets.md#按验收场景查找任务)查找原始条件，历史复测见 [v0.3.0](acceptance-v0.3.0.md#审查修复后复测)、[v0.2.0](acceptance-v0.2.0.md#审查修复后复测)和[首版](acceptance-v0.1.0.md)。

- **C16** 逐项核对 4 个短段的组号 1、1、1、2 及整批只发一次。要测严格串行顺序时，显式选择一路并发。
- **C23** 任务内等价输入继续复用。恢复后再次主动翻译，缓存开启可命中，停用则重新请求。单段或划词重试跳过读取。
- **B25、C31** 在普通窗口核对允许缓存的实际字段，再关闭并确认清空，核对后续翻译和重启均无持久译文。另测无痕窗口及最后一个窗口关闭。
- 保留 A06 空页零请求、A09 按标识对齐、隐藏裁切、凭据回显、退避期间原位替换与网站节点恢复的断言。空页仍等待后续正文，新版本在稳定后才有资格发送。

## 常用命令

在按[开发指南](DEVELOPMENT.md)安装依赖后，从仓库根目录运行。

```sh
pnpm typecheck
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
```

`typecheck` 先生成 WXT 类型。`test:e2e` 会先构建 Chrome 生产包。定向复现时先运行 `pnpm build`，再运行 `pnpm exec playwright test --grep A09` 等命令。筛选只匹配测试标题，完整验收仍运行全套。若检查刚打好的 ZIP，先比较解压目录与 `.output/chrome-mv3/`，再直接运行 `pnpm exec playwright test`，避免中间重建。

## 整版复测

在仓库根目录运行。以下命令从已提交的 `HEAD` 解出干净归档，需复测指定提交时替换第一行中的 `HEAD`。下例使用带 `shasum` 的 macOS 环境。先确保本机有 Playwright 配套的 Chromium。独立构建三份旧版，分别走首版偏好迁移、v0.2.0 和 v0.3.0 同路径升级，保留各自的扩展标识。单独验证时可用下方的定向命令。

```sh
candidate=$(git rev-parse HEAD)
set -e
previous=$(mktemp -d)
mkdir "$previous/candidate"
git archive "$candidate" | tar -x -C "$previous/candidate"
for ref in b76a6ba 517b651 fa63751
do
  mkdir "$previous/$ref"
  git archive "$ref" | tar -x -C "$previous/$ref"
  (cd "$previous/$ref" && pnpm install --frozen-lockfile && pnpm build)
done
cd "$previous/candidate"
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
cp -R .output/chrome-mv3 "$previous/production"
pnpm zip
archive=.output/transhin-0.4.0-chrome.zip
unzip -t "$archive"
unzip -q "$archive" -d "$previous/unpacked"
node -e "const m=require('./.output/chrome-mv3/manifest.json'); require('node:assert/strict').deepEqual([m.manifest_version,m.version],[3,'0.4.0'])"
diff -qr "$previous/production" "$previous/unpacked"
diff -qr .output/chrome-mv3 "$previous/unpacked"
shasum -a 256 "$archive"
TRANSHIN_UPGRADE_FROM="$previous/b76a6ba/.output/chrome-mv3" \
TRANSHIN_UPGRADE_FROM_V020="$previous/517b651/.output/chrome-mv3" \
TRANSHIN_UPGRADE_FROM_V030="$previous/fa63751/.output/chrome-mv3" \
pnpm exec playwright test --workers=2 --reporter=list
```

上述命令结束后仍在候选归档内，可继续下节对照。保留新包的哈希值、清单、命令、操作系统与浏览器版本、测试数量和例外。两次构建及解压目录都应逐文件一致。用同一 ZIP 的独立副本补做桌面检查。完整依赖已经缓存时，安装命令可加 `--offline`。环境变量省略时，部分用例改为准备旧格式数据或直接重启当前构建，无法证明旧版升级成功。

## 长文请求与显示对照

保留整版复测生成的旧构建目录和候选生产目录。用单个工作进程分别启动两个版本，每轮使用新的隔离资料。省略旧构建变量时只运行候选断言。见[测量口径、逐轮数据及额度对照](performance-v0.4.0.md)。

```sh
TRANSHIN_UPGRADE_FROM_V030="$previous/fa63751/.output/chrome-mv3" \
pnpm exec playwright test tests/e2e/performance.spec.ts --workers=1 --repeat-each=3 --reporter=list
```

[性能用例](../tests/e2e/performance.spec.ts)按浏览器的请求事件核对实际派发顺序，再按批次首个标识对应模拟服务记录，逐批比较**每个**段落、标识与组号。并发连接的收件顺序可能变化。峰值、请求次数、Token 和返回内容按照服务实收计算。另用[视区重排](../tests/e2e/viewport.spec.ts)和[单页并发](../tests/e2e/page-concurrency.spec.ts)挂起首轮并独立放行，核对换位与补位。

## 从首版升级偏好

[B08 偏好回归](../tests/e2e/upgrade-preferences.spec.ts)默认用首版扩展页面存储格式准备升级数据，并用当前生产构建复测重启和多页选择。要验证从实际首版构建升级，先在独立目录从 `b76a6ba` 构建 v0.1.0，再在当前版本运行以下命令，把变量换成该首版产物的绝对路径。

```sh
pnpm build
TRANSHIN_UPGRADE_FROM=/path/to/v0.1.0/.output/chrome-mv3 pnpm exec playwright test tests/e2e/upgrade-preferences.spec.ts tests/e2e/page-command.spec.ts tests/e2e/selection-command.spec.ts
```

其中 `Saved preferences` 用例先在旧构建通过设置页保存模型与偏好。第一次重启前，夹具保持隔离个人资料和扩展加载路径不变，在浏览器运行时重新加载当前构建，等新后台激活后再重启。只在浏览器关闭时替换文件，可能留下首版的后台监听。打开面板迁移后再次重启，核对两个文档的临时选择和本机模拟服务收到的请求。另一个用例从整页快捷键触发迁移，遇到服务授权失效时单独授权并再次触发。不要把日常使用的 Chrome 个人资料作为测试目录。

仅需复测首版升级路径时，保留同一环境变量，移除测试文件参数以运行当前套件。在干净工作区也可用 Git 归档还原旧版，无需依赖任何本地旧产物。

```sh
legacy=$(mktemp -d)
git archive b76a6ba | tar -x -C "$legacy"
(cd "$legacy" && pnpm install --frozen-lockfile && pnpm build)
pnpm build
TRANSHIN_UPGRADE_FROM="$legacy/.output/chrome-mv3" pnpm exec playwright test
```

## 从 v0.2.0 升级翻译偏好

[C01 升级用例](../tests/e2e/upgrade-styles.spec.ts)默认复测当前生产构建重启。验证同路径升级时，先从 `517b651` 独立构建 v0.2.0，再在当前工作树执行以下命令。变量指向旧版生产目录，和首版升级变量分开。

```sh
pnpm build
TRANSHIN_UPGRADE_FROM_V020=/path/to/v0.2.0/.output/chrome-mv3 pnpm exec playwright test tests/e2e/upgrade-styles.spec.ts tests/e2e/translation-styles.spec.ts
```

该用例通过 `--load-extension` 启动隔离 Chromium，在同一加载路径替换构建，从浏览器扩展管理页重新加载后重启。核对扩展标识、两份模型及修订号、两项主机授权、独立划词接收方、Icelandic、界面语言和深色外观。用调试协议重复安装临时扩展可能清除可选授权，不能据此判定升级是否保留授权。[C02 风格用例](../tests/e2e/translation-styles.spec.ts)单独验证缺少主机授权时的首次快捷键、授权后零请求、恢复原文与四种风格的请求差异。

## 从 v0.3.0 升级及多窗口编辑

[D02 升级用例](../tests/e2e/upgrade-performance.spec.ts)先在 `fa63751` 的生产包中保存两份有授权的模型、独立划词模型、自定义目标、界面语言、外观、技术文档风格、多行提示词与词条。同路径重新加载后重启，核对版本、标识、授权、修订、偏好及新增数据的初始状态。再主动翻译整页和选区，检查两份凭据及规则各自的接收方。省略 `TRANSHIN_UPGRADE_FROM_V030` 仅复测当前包重启。

```sh
pnpm build
TRANSHIN_UPGRADE_FROM_V030=/path/to/v0.3.0/.output/chrome-mv3 \
pnpm exec playwright test tests/e2e/upgrade-performance.spec.ts tests/e2e/performance-settings.spec.ts
```

[多窗口设置用例](../tests/e2e/performance-settings.spec.ts)同时提交同组内不同字段和同一字段，核对独立修改、冲突提示和重新读取。用隔离资料填满扩展本地存储，核对保存失败时的草稿和生效值。腾出空间修正后重启，对照额度暂停及主动继续后的实发批次。另延迟面板收到的用量摘要，检查另一窗口刚保存的上限不会被旧响应覆盖。

## 风格、提示词与多页设置

[C05、C06、C11 整页提示词用例](../tests/e2e/prompts.spec.ts)覆盖中英文设置、保留换行、重名和空白校验、删除确认、重启、面板摘要及快捷键。用本机模拟服务对照模型列表、试译及整页请求，核对接收方、提示词字段、模板字面量和零请求操作。

[C06 多窗口设置](../tests/e2e/rule-editing.spec.ts)在两个设置页分别编辑不同记录和同一记录，核对删除、同名重建、双语字段提示与焦点。测试仅在隔离资料中将扩展本地存储填至剩余不足 256 字节，实际触发写入失败。另开设置页核对旧值，保持草稿并停止后台，修正后提交，再重启浏览器核对默认项与词条目标。全程零模型请求。

[C03–C05 当前文档选择](../tests/e2e/page-rules.spec.ts)用两个标签页验证临时风格、指定或停用提示词、恢复跟随、换文章和刷新。对照面板与快捷键的实际请求，在改名、删除与同名重建后检查引用。挂起整页与独立划词请求，核对单段重试、新增正文、确认重译及独立划词的结果。

## 按行为定位用例

| 场景 | 重点检查 | 主要浏览器测试 |
| --- | --- | --- |
| D01–D04 | 新装和 v0.3.0 原路径升级、重启后两项授权、偏好与实际接收方。双语键盘校验，多窗口草稿与无空间写入 | [升级](../tests/e2e/upgrade-performance.spec.ts)、[多页编辑](../tests/e2e/performance-settings.spec.ts)、[批量](../tests/e2e/batch.spec.ts)、[并发](../tests/e2e/concurrency-settings.spec.ts)、[额度](../tests/e2e/quota.spec.ts) |
| D05–D07、D10、D14 | 同源换路径、换模型修订及目标、改提示词、改适用词条、部分命中、无人接收、开关和清空 | [单段与改选](../tests/e2e/cache.spec.ts)、[分组](../tests/e2e/cache-groups.spec.ts)、[缓存设置](../tests/e2e/cache-control.spec.ts) |
| D16–D20 | 比较 4、10、11 段分组和实发码点，测超长单发、稳定时间边界、三路并发和最新视区优先 | [合批](../tests/e2e/batch.spec.ts)、[相邻正文](../tests/e2e/context.spec.ts)、[跟进正文](../tests/e2e/follow-reading.spec.ts)、[视区顺序](../tests/e2e/viewport.spec.ts)、[单页并发](../tests/e2e/page-concurrency.spec.ts) |
| D28、D30、D31 | 报告合计、未拆分、估算、按次结算和迟到校正。实收消息与原始输出独立复算 | [用量](../tests/e2e/usage.spec.ts)、[估算](../tests/e2e/usage-estimate.spec.ts)、[传输中断](../tests/e2e/usage-interruption.spec.ts)、[异常值](../usage/tokens.test.ts) |
| D33–D36 | 两页同时竞争同一额度，核对两项预留、发前跨日、等待结算、暂停后主动继续。用[受控时区](../usage/calendar.test.ts)另测夏令时 | [额度竞争](../tests/e2e/quota-competition.spec.ts)、[跨日](../tests/e2e/usage-midnight.spec.ts) |
| D38–D41 | 中止后台、重启浏览器、填满存储、无痕窗口关闭后马上重开。核对生效额度、名额、实发次数和全部存储区 | [中断恢复](../tests/e2e/usage-recovery.spec.ts)、[无痕用量](../tests/e2e/usage-incognito.spec.ts)、[双服务](../tests/e2e/privacy-windows.spec.ts) |
| D05、D09、D10、D14、D24、D28、D29 | 核对面板和设置页的页数、首次显示的段落数、划词成功次数、试译、缓存查询及有效命中。测试隐藏、重挂、副本、局部重查、失败后重试和跨日 | [阅读结果统计](../tests/e2e/usage-reading.spec.ts)、[入口合计](../tests/e2e/usage-actions.spec.ts)、[部分命中](../tests/e2e/cache-groups.spec.ts)、[跨日](../tests/e2e/usage-midnight.spec.ts) |
| D05、D17、D33、D36 | [向上选取完整组](../translation/context.test.ts)、按实发消息核对一个或两个组的预留、差 1 Token、在途竞争、超长单段与额度暂停后的部分缓存、术语及副本交付 | [整组缩批与本地交付](../tests/e2e/quota-groups.spec.ts) |
| D01、D03、D32、D33、D36 | [单组额度边界](../usage/limits.test.ts)、中英文设置、关闭重开、实际收件复算及调低上限后超额结算。挂起最后一次权限检查后取消，核对两项预留即时释放。暂停后改写，确认继续仅发最新正文 | [整页额度](../tests/e2e/quota.spec.ts) |
| D28、D30、D32、D34、D37 | 同篇换模型、重译及追加正文。划词和试译轮流占用预留，核对真实收件、缺失用量估算及拒绝后不补发。另测服务限流、余额、鉴权及主动重试 | [划词、试译和重译额度](../tests/e2e/quota-actions.spec.ts) |
| D12、D13、D15 | [UTF-8 计量与淘汰边界](../cache/entry.test.ts)、后台受控时间、重启、填满 100 MB、双窗口同键替换和并行写入、写入失败回滚与实际收件 | [期限和空间](../tests/e2e/cache-retention.spec.ts)、[停用与清空](../tests/e2e/cache-control.spec.ts)、[单段缓存](../tests/e2e/cache.spec.ts) |
| D07、D09、D10、D40、D41 | [单词匹配范围](../cache/word-key.test.ts)、同句不同位置、切换界面语言后重查和复制、跨标签页手动重试、迟到结果及无痕隔离 | [单词释义缓存](../tests/e2e/cache-word.spec.ts) |
| D07、D09、D10、D40、D41 | [完整选区与规则匹配](../cache/direct-key.test.ts)、重启后跨段复用、HTTP 与 HTTPS 命令修改、双服务权限、手动重试和无痕隔离 | [选区直译缓存](../tests/e2e/cache-direct.spec.ts) |
| C05、C07、C13、C14 | 规则修改提示、暂停、等待新正文、在途连接中止和退避期间的账户限制。用隔离 Chromium 停止后台工作线程，验证恢复后的划词重试及[旧版本核对](../translation/rules.test.ts) | [规则变更](../tests/e2e/rule-changes.spec.ts) |
| C08–C10 | [确定性术语匹配](../glossary/protect.test.ts)、冲突提示、跨强调与隐藏边界、纯术语零请求和计数、仅占位失败与重试 | [glossary](../tests/e2e/glossary.spec.ts) |
| C11、C12 | 冲突提示词和技术风格、同组重复术语、仿冒标记、跨段借用命令与独立重试。另测[跨标签的字面标记](../translation/document.test.ts)、[编号位数变化与格式范围](../glossary/protect.test.ts)和[逐项校验](../translation/response.test.ts) | [glossary](../tests/e2e/glossary.spec.ts)、[prompts](../tests/e2e/prompts.spec.ts) |
| C20、C21 | [逐项对齐](../translation/response.test.ts)、乱序与重复标识、整包破损与密钥回显。核对逐段归属、失败计数、重试期间的进度、拒绝移位按钮和旧请求标识、恢复原文 | [group-retry](../tests/e2e/group-retry.spec.ts)、[retry](../tests/e2e/retry.spec.ts) |
| D06、D24、D25、D29 | 滚动后让排队副本与在途组相同，核对实发、链接与进度。移动在途句子到同容器的新章节。退避期间新增副本、隐藏后重现及最后一次无人接收时，核对发出时间、请求标识、重试次数与缓存 | [并发复用](../tests/e2e/concurrent-reuse.spec.ts)、[稳定时钟](../translation/stability.test.ts)、[两种删除与连续替换顺序](../tests/e2e/group-outages.spec.ts) |
| D10、D11、D23、D24 | 多组同发时混入未知、前次和重复标识，检查不同副本的失败位置、双击重试、网页移入的输入框、跨组保护标识、纯文本回退与本地重挂。核对整包截断和候选答案回显虚构密钥时的实际收件与缓存 | [多组响应与单段重试](../tests/e2e/batch-retry.spec.ts) |
| D06、D08、D11、D23 | [核对摘要](../cache/key.test.ts)，改变批内编号、命令空白、断点、格式和链接。检查网页、收件与实际留存，注入错误归属、破损标识和不可信范围，对照联网与回放的重挂、改址和恢复 | [整页富文本缓存](../tests/e2e/cache-rich.spec.ts) |
| A01 | 首次设置、偏好、打开面板零模型请求 | [first-run](../tests/e2e/first-run.spec.ts)、[preferences](../tests/e2e/preferences.spec.ts) |
| A02–A04 | 持久化、密钥隔离、列表失败后手填、试译、连接地址与权限 | [model-catalog](../tests/e2e/model-catalog.spec.ts)、[custom-model](../tests/e2e/custom-model.spec.ts)、[cloud-models](../tests/e2e/cloud-models.spec.ts)、[local-model](../tests/e2e/local-model.spec.ts) |
| A05–A08 | 段落切分、屏外正文、目标语言、过滤、排版和交互 | [document](../tests/e2e/document.spec.ts)、[language](../tests/e2e/language.spec.ts)、[reading](../tests/e2e/reading.spec.ts) |
| A09、B17、B20 | 非法项、占位符与重试。改写、替换、隐藏、折叠、删除或 CSS 尺寸过渡后核对请求、已处理数和译文对应关系。v0.2.0 允许稳定且可读的新版本单独发送，过期版本计为跳过 | [retry](../tests/e2e/retry.spec.ts)、[reading](../tests/e2e/reading.spec.ts)、[reading-versions](../tests/e2e/reading-versions.spec.ts) 与下列结果对齐单测 |
| A10–A12 | 任务去重、重译、切页、暂停、超时与限流、账户停止、取消及恢复 | [controls](../tests/e2e/controls.spec.ts)、[page-selection](../tests/e2e/page-selection.spec.ts)、[outages](../tests/e2e/outages.spec.ts) |
| A13 | 不能注入或拒绝服务授权时无正文外发 | [reading](../tests/e2e/reading.spec.ts) |
| D10、D18、D19、D26、D27、D31、D42 | 延迟真实 IndexedDB、模型主机和原文档访问检查，核对两端实收、页面、浮窗、预留、命中和最近使用时间。换密钥与改名分测。站点屏蔽、跨站导航与模型撤权分开记录，均不能证明单独撤销当前文档的临时权限 | [缓存与派发](../tests/e2e/dispatch-validity.spec.ts)、[重选](../tests/e2e/dispatch-reselection.spec.ts)、[终止与退避](../tests/e2e/dispatch-stop.spec.ts)、[发送方](../translation/service.test.ts) |
| C14、C24、C32 | 授权期间切换文章、标签、默认模型和提示词，屏蔽站点，在途与退避时分别撤权、单独授权及重定向。合成网页用同步请求暂时占用主线程，派发前换密钥、改选划词账户或触发账户限流，核对两个服务的实收内容及中止状态 | [授权和派发](../tests/e2e/authorization.spec.ts)、[换文章](../tests/e2e/navigation.spec.ts) |
| B10、B15 | 模型授权与网页临时权限分离，当前文档站点屏蔽、浏览器扩展详情撤权、等待稳定和划词请求途中撤权、重新授权、两个服务分别停止 | [access-removal](../tests/e2e/access-removal.spec.ts) |
| B25、C31、C32 | 在独立的临时 Chromium 个人资料中开启开发者模式和「在无痕模式下启用」，核对普通和无痕窗口的实际请求、控制台及重启前后的存储。另测拒绝重定向 | [privacy-windows](../tests/e2e/privacy-windows.spec.ts) |
| B12、B24 | 划词超时与重试、两个标签页和试译共享限流、账户停止、试译恢复与独立配置。检查实际请求时间、浮窗、面板计数及已完成译文 | [selection-outages](../tests/e2e/selection-outages.spec.ts)、[可控时钟](../tests/e2e/selection-clock.spec.ts)、[outages](../tests/e2e/outages.spec.ts) |
| B01、B04、B05、B07、B10、B12、B25 | 面板启用划词，完整范围校验、子帧焦点、空行和行内命令保护、授权提示、危险输出、重译期间划词独立与在途失效 | [selection-button](../tests/e2e/selection-button.spec.ts) |
| B02、B05、B07、B08、B10、B11 | 新文档通过原生快捷键划词，在途重复触发、选区不安全、升级迁移、改键和解绑 | [selection-command](../tests/e2e/selection-command.spec.ts) |
| C13 | 在新文档用浏览器快捷键查同句第二个词，核对独立划词模型的请求。另用按钮复测词界、切换目标、原样保留和无语境的目标语言词。检查中英文浮窗、剪贴板和原句失效。原生右键菜单需另测 | [selection-terms](../tests/e2e/selection-terms.spec.ts) |
| C03、C10、C14 | 通过按钮、快捷键核对同主机两份配置及显式指定相同模型时的提示词边界。对照中英文说明、适用词条数、跨段借用标识、单独重试、自动退避、无授权本地复制及混合段落的顺序。原生右键菜单需另测 | [selection-rules](../tests/e2e/selection-rules.spec.ts) |
| B03–B05、B07、B12、B25 | 重复单词的句内位置、裁切区域与无安全语境的回退、句子变化时旧释义失效 | [selection-word](../tests/e2e/selection-word.spec.ts)、[词句边界](../selection/word.test.ts) |
| B06、B07、B09、B12 | 窗口边缘的长译文、外观和语言、键盘操作、剪贴板授权与拒绝、切换选区、重试前改选，以及整页运行、暂停和取消时的划词 | [selection-dialog](../tests/e2e/selection-dialog.spec.ts) |
| B08–B11、B22 | 整页命令、改选后恢复、受限页与模型授权。通过 [Chromium 窗口](../tests/e2e/browserUI.ts)派发按键，在 Chrome 扩展快捷键管理页改键和解绑 | [page-command](../tests/e2e/page-command.spec.ts) |
| B08、B09、B12 | 划词与整页模型的共用和切换、接收方提示、重启后的自定义语言、删除与改名、已有任务隔离 | [selection-model](../tests/e2e/selection-model.spec.ts)、[page-selection](../tests/e2e/page-selection.spec.ts) |
| B13–B15、B19 | 请求在途时滚动、追加评论，核对视区和前方两屏的顺序、译文引起的换位、混排过滤、列表与表格、行内命令、明暗主题和单段重试 | [viewport](../tests/e2e/viewport.spec.ts)、[mixed-reading](../tests/e2e/mixed-reading.spec.ts) |
| C15–C17、C23 | 观察三段逆序、四段分两组同批、规整空白前后的字面量、非 BMP 字符和超长单段。验证同一句在不同上文下各自对齐 | [相邻段落](../tests/e2e/context.spec.ts)、[视区排序](../translation/viewport.test.ts) |
| C17–C19 | 挂起首组，跳转锚点后反向滚动并改变窗口大小，检查各优先范围内的分组、顺序和隐藏边界。用浏览器可控时钟检查每 200 毫秒改写中间段时两侧先分别完成，最后改写满 1,000 毫秒才发送中间段 | [视区与预取](../tests/e2e/viewport.spec.ts)、[流式正文](../tests/e2e/follow-reading.spec.ts)、[语义边界](../tests/e2e/context.spec.ts) |
| C22、C23 | 用端口、商店上文和重复句核对整组输入、标识与组内位置。暂停时重建副本、移除发起位置、增删前文和清空后重建，对照请求、译文链接、进度及共享重试次数 | [语境与重绘](../tests/e2e/context-reuse.spec.ts)、[单段复用](../tests/e2e/reading-redraw.spec.ts) |
| C19、C22、C24 | 挂起同组响应后改写、隐藏和恢复正文，核对每个位置的译文、总数及实际请求。关闭面板后删除排队中间段，暂停切页后改命令和样式规则，检查继续、取消、中止连接和恢复原文 | [组内版本与控制](../tests/e2e/group-versions.spec.ts)、[任务控制](../tests/e2e/reading-controls.spec.ts)、[换文章](../tests/e2e/navigation.spec.ts) |
| C21、C24、C25 | 在可控时钟下核对多段重试间隔、标识和单段恢复。退避期间删除中间段、重绘、切页和滚动，核对等价副本、可见段与后续新段的请求。交错注入跨页限流、账户停止，验证改风格、划词与主动试译 | [多段故障](../tests/e2e/group-outages.spec.ts)、[划词故障](../tests/e2e/selection-outages.spec.ts)、[独立配置与凭据修订](../tests/e2e/outages.spec.ts) |
| B15、B16、B21–B23 | 空讨论区、关闭面板后新评论、初始流式文字、响应式页面及停止跟进。用可控时钟核对 999 和 1,000 毫秒时哪些单元稳定 | [follow-reading](../tests/e2e/follow-reading.spec.ts)、[稳定时间单测](../translation/stability.test.ts) |
| B17、B18、B20 | 合成讨论页重建标题和评论，核对共享请求、行内命令差异、各位置计数、修复上限与失败后手动重试。恢复原文后先核对两种命令分别命中，再停用缓存核对重新请求与任务内去重 | [reading-redraw](../tests/e2e/reading-redraw.spec.ts) |
| B09、B11、B22 | 更换密钥后旧任务立即停止。按换密钥之前已排队和停止后才新增两种顺序核对取消数与模型实际收件，随后用整页命令恢复、重译，删除模型后再恢复 | [reading-controls](../tests/e2e/reading-controls.spec.ts) |
| B11、B15、B17、B20–B23 | 跨面板暂停与切页、多次改写、改选和配置失效。用原生整页快捷键恢复等待稳定、在途、暂停、空闲和取消后的任务，核对请求中止、重绘后的原文和表单 | [reading-controls](../tests/e2e/reading-controls.spec.ts) |
| B22、B23 | 锚点、换文章、前进后退、刷新和关页。检查退避与在途请求、已显示内容、授权期间的旧命令 | [navigation](../tests/e2e/navigation.spec.ts) |
| C26、C28 | 核对调序后的强调、删除线、命令和按键，实际复制命令。跨段借用格式时检查纯文本、进度及零补发，命令丢失时只重试该段 | [行内格式](../tests/e2e/inline-formats.spec.ts)、[边界和嵌套校验](../translation/response.test.ts) |
| C23、C27、C29、C30 | 在合成讨论页重建在途、已完成和失败的段落，核对各位置的链接、进度、实发内容和三次修复上限。改写、复制和移出嵌套译文节点，取消后再挂回旧副本，用面板和整页快捷键分别恢复，检查原控件、输入值、监听器和样式 | [富文本重绘与恢复](../tests/e2e/rich-redraw.spec.ts) |
| C26–C28 | 在合成页面调换同名链接顺序，验证鼠标和键盘操作、原事件、窗口隔离和实际请求去向。分别在请求在途、显示后和取消后改动地址，核对基址、协议、下载动作、嵌套与模型伪造地址的回退 | [译文链接](../tests/e2e/translated-links.spec.ts) |
| C10、C12、C26、C28、C29 | 同组倒序返回不同长度的术语、命令与链接，核对实际目标、逐字复制和纯文本回退。320 像素宽的明暗主题中核对 Flex 标题、Grid 正文、嵌套列表和单元格。另用网站样式隐藏译文链接，核对整段可读、划词和新增正文请求及恢复 | [术语与链接](../tests/e2e/glossary.spec.ts)、[技术页](../tests/e2e/technical-layout.spec.ts)、[展开后的字形边界](../translation/document.test.ts) |

Vitest 覆盖[地址校验](../models/profile.test.ts)、[错误分类](../models/failure.test.ts)、[阅读单元](../translation/document.test.ts)、[语言筛选](../translation/language.test.ts)和[按标识对齐](../translation/response.test.ts)。先给可复现的输入和独立期望，再通过公开行为验证。保留真实浏览器对布局、权限和实际请求的检查。

[D03 并发设置](../tests/e2e/concurrency-settings.spec.ts)核对两种界面的键盘编辑、错误提示、重启与恢复默认。[D21、D22 跨窗口调度](../tests/e2e/concurrency.spec.ts)从本机模拟服务检查云端和回环地址的在途峰值、调低与调高后补位、主动操作与两篇文章的实发顺序，以及取消和切页。[受控时钟与文档轮换](../models/concurrency.test.ts)单独检查长时间等待和同一文档多次排队。

[D26 并发故障](../tests/e2e/concurrent-outages.spec.ts)通过本机模拟服务挂起传输、逆序返回限流、让临时故障附带 `Retry-After`，核对其他批次补位、实发标识和重试时间。[多窗口试译](../tests/e2e/concurrency.spec.ts)检查调低并发后的账户停止通知和同时修复同一配置时的限制。[受控时钟](../models/concurrency.test.ts)检查发送后第 25 秒的超时和最长等待期的毫秒边界。

在本机代理复用连接的实测中，Chromium 收到 HTTP 408 后曾在同一次 `fetch` 中重复发送相同标识的请求。扩展无法看到浏览器内部的每一次重发。验证扩展的重试间隔时可用 HTTP 504，验证传输超时时让服务持续挂起，同时核对实际收件和段落标识。

[D16、D20、D21、D27 单页并发](../tests/e2e/page-concurrency.spec.ts)在本机模拟服务挂起多个批次，只放行其中一批，按实际连接、段落标识、富文本位置及面板进度核对补位和取消。需要严格先后顺序的旧版用例通过 [serial](../tests/e2e/reading.ts) 使用默认一路的回环服务。同源换文章后需要逐次实发的[导航测试](../tests/e2e/navigation.spec.ts)先在设置页关闭本地译文缓存。

## 多段回归怎么判定

- 先核对每次请求的全部段落、顺序和标识，再核对每个原文位置、译文、失败入口和进度。要保留独立请求的对照样例，可放在不同文章、评论或明确的语义边界两侧。另保留同组多段的乱序、丢项和局部过期检查。
- 可见文本正确还要检查格式范围、链接真实目标、键盘与还原后的网页行为。完整纯文本是可接受的格式回退路径。必要命令、词条或段落标识损坏时则须拒绝写入。不能靠删除旧的零请求或原文保真断言使测试通过。
- 用[固定短文](acceptance-v0.3.0.md#合成短文逐项对照)逐次对照单发与组合、指定译法、否定、引用、数值、语序和命令。模拟服务按收到的输入选择可区分的结果，同时安排结构合法但语义错误的反例。仅在另有授权时使用真实服务，对同一材料、模型与目标单独记录语言质量。

## 审查修复后的定向复测

### v0.4.0

[修复对照](reviews/v0.4.0.md#修复对照)按两份报告分别列出 首轮 14 个提交和回执恢复补修涉及的用例。[定向命令](reviews/v0.4.0.md#修复时的定向检查)复查试译、权限、缓存回显和用量边界。另用下列命令复核不依赖浏览器的故障时间点、额度与缓存兼容性。

```sh
pnpm exec vitest run models/concurrency.test.ts usage/incognito.test.ts usage/recovery.test.ts \
  cache/entry.test.ts cache/key.test.ts
```

- [试译与并发](../tests/e2e/concurrency.spec.ts)在主机权限检查期间分别换密钥和下调并发，核对未发请求的预留退回、队列及收件数。撤权后再授权不自动重发。同一修订出现新的鉴权或额度错误时，已发试译不能展示旧成功。
- [重译测试](../tests/e2e/reading-controls.spec.ts)先保留原任务与在途评论，核对新主机授权前没有中止，再检查获权和旧连接中止。[授权操作](../tests/e2e/permission.ts)保留 750 毫秒等待，核对允许按钮可用，点击后确认弹窗消失。另见[授权复测](acceptance-v0.4.0.md#授权测试修订)中手动构造的过早点击和实际超时的区别。
- [额度](../tests/e2e/quota.spec.ts)先等到非零预留，再调低上限，核对两项预留都归零、实际收件为零。[站点屏蔽](../tests/e2e/access-removal.spec.ts)还要核对原文档的时间原点、页数和单页额度。
- [无痕会话单测](../usage/incognito.test.ts)在后台存活时拒绝会话写入再恢复。[恢复单测](../usage/recovery.test.ts)对照普通与无痕用量、两次中断、跨日、重复通知和后台退出。若所有可用存储持续不可写且后台退出，参见[回执恢复的边界](reviews/v0.4.0.md#回执恢复的边界)。
- [浏览器中断测试](../tests/e2e/usage-interruption.spec.ts)分别阻断普通日汇总、会话文章或迟到校正的首次写入。最后一种要等本地备份成功再重启后台。复查本页和今日均为 50,000 Token、1 次调用、0 预留，继续翻译受上限拦截。另见[补修包的复测命令](acceptance-v0.4.0.md#补修包的复测命令)。

### v0.3.0

以下是 v0.3.0 的补修回归集。用已核对的生产目录，运行下列命令可重查涉及新场景的整份测试文件。其中包含既有的回归用例，总数会多于[验收记录](acceptance-v0.3.0.md#审查修复后复测)中单列的新增项。v0.4.0 整版复测仍需三条实际升级路径和完整套件。

```sh
pnpm exec vitest run selection/format.test.ts translation/viewport.test.ts glossary/protect.test.ts
pnpm exec playwright test context.spec.ts context-reuse.spec.ts group-versions.spec.ts group-retry.spec.ts group-outages.spec.ts selection-button.spec.ts selection-word.spec.ts rich-redraw.spec.ts
```

| 场景 | 复测重点 | 文件 |
| --- | --- | --- |
| B03、B05、B17、C17、C31 | 先测量溢出、部分裁切、缩放、内缩路径与矩形范围，再核对整页与查词请求未带隐藏文字。段首尾的隐藏文字应隔开上下文，可滚动的屏外内容仍应翻译 | [相邻段落](../tests/e2e/context.spec.ts)、[查词](../tests/e2e/selection-word.spec.ts) |
| C19、C22–C24、C31 | 派发前隐藏中段。只改样式表时，核对空闲任务撤下、恢复译文与失败提示。同一容器内删除一节或在两侧加标题，核对重复语句和未被页面接收的迟到响应。原位替换后改写成邻段文字、连续替换或移往其他语境，分别核对归属和重发范围 | [派发与版本](../tests/e2e/group-versions.spec.ts)、[语境复用](../tests/e2e/context-reuse.spec.ts) |
| C24、C25 | 准备两组相同的三段文字，限流退避时暂停并切走。在一次改动中删除首组中段、替换第三段、追加新段并滚动，重开面板确认只跳过一处、六处等待。互换删除和替换的顺序也应保持同样计数。继续后核对拆开的重试、下一组重复内容和新段的实际发送次序 | [多段故障](../tests/e2e/group-outages.spec.ts) |
| C12–C14、C20 | 截断的保护标识让本段失败，合法的原文字样仍能还原。不可见字符不能充当单词主释义、其他释义或可复制的选区译文 | [单词释义](../selection/format.test.ts)、[划词直译](../tests/e2e/selection-button.spec.ts)、[逐段重试](../tests/e2e/group-retry.spec.ts) |
| C20、C27、C30 | 重试时往提示内移入输入框。网站观察地址并立即或延迟改写时核对自动更新上限。嵌套副本中替换同文标签，检查恢复后的节点身份、值与点击事件 | [重绘与恢复](../tests/e2e/rich-redraw.spec.ts) |

[视区测试](../translation/viewport.test.ts)逐组检查当前屏、预取区和其他位置的次序。[术语测试](../glossary/protect.test.ts)也通过整页使用的分段接口检查单段保护。

## 普通与无痕窗口的数据边界

构建后运行 `pnpm exec playwright test tests/e2e/usage-incognito.spec.ts`。[D38、D40、D41](../tests/e2e/usage-incognito.spec.ts) 在两个无痕窗口交替查词、直译和翻译整页，核对普通缓存的实际键值、模拟服务收件、并发和账户限制、后台重启后的预留与暂停、最后一个窗口关闭后的清理。立即重开以 Chrome 的窗口移除事件为准。另用 [受控时钟](../usage/incognito.test.ts) 验证交给传输层后中断和结算回执丢失的情形。

运行 `pnpm build` 和 `pnpm exec playwright test tests/e2e/privacy-windows.spec.ts`。[B25 与 C31 用例](../tests/e2e/privacy-windows.spec.ts)在隔离的 Chromium 个人资料中分别启动普通窗口和显式允许扩展运行的无痕窗口。仅使用合成网页、虚构密钥与本机 HTTPS 模拟服务。新窗口可能先于 Playwright 接管开始加载，网页和两个服务的请求均从本机服务端记录。

[#88](specs/v0.4.0-tickets.md) 在 macOS 27.3.1 arm64、Node.js 24.24.0、pnpm 11.25.0、Playwright 1.62.1 配套的 Chrome for Testing 151.0.7922.34 上复测。C31/D41 用两份配置在普通窗口交换整页和独立划词角色，另在无痕窗口验证收件。每轮均观察到下表所列请求。打开面板、保存偏好、选字、单独授权、恢复原文、命中缓存和浏览器重启本身均无模型请求。

| 接收方 | 逐项观察 |
| --- | --- |
| 整页模型，共 7 次 | 模型列表 1 次、固定试译 1 次、共用划词时单词、短语、跨段选区各 1 次、四段同批 1 次（前三段为第 1 组，末段为第 2 组）、仅失败段重试 1 次。提示词正文仅随短语、跨段直译、整页与重试发送 |
| 独立划词模型，共 8 次 | 模型列表 1 次、固定试译 1 次、短语与跨段选区各 1 次、查单词含两次手动重试共 3 次、重启后主动查词 1 次。无整页提示词，单词只附本句、偏移和既有协议字段 |
| 原文链接、网页伪造指令和模型输出中的其他目标 | 0 次。译文链接指向原文目标，模型返回的图片标签显示为文字，未创建图片节点 |

[请求与存储断言](../tests/e2e/privacy.ts)检查各次请求的目标、鉴权、消息字段及逐段文字和格式范围，核对未用提示词、未命中词条、隐藏区域、链接属性、Cookie 和来源页标记均未外发。服务回显原始或转义密钥、返回任意错误时，核对结果、可观察的控制台和未捕获异常。授权后的内容脚本读不到扩展本地配置。普通窗口用已存在的键验证面板与内容脚本无法通过消息枚举或读取缓存、清空缓存、切换开关或删除模型。面板收到的模型目录仅含公开字段及是否保存密钥的标记。另用[多窗口用量测试](../tests/e2e/usage.spec.ts)核对跨页读取。

- 普通窗口在首次请求前没有缓存。查词和共用模型直译后留存 3 条，独立直译、四段整页与重试完成后共 9 条。逐个核对 IndexedDB 的库、表、索引、摘要键、版本、时间、UTF-8 字节数与完整译文值。词条和命令只保留占位符，保留必要格式范围，无明文原文索引、所在句、链接属性或服务错误。恢复原文再读四段，包括重试补齐的一段，两个服务都没有新增收件。
- 关闭缓存仍有 9 条，确认清空后为 0，已显示译文不变。关页清除临时文章计数。重启后保留普通窗口当日汇总与已保存的设置，首次主动查词仍无持久译文。B25 另在关闭并清空后查词、直译和整页翻译，核对接收、恢复、关页和重启后均无持久译文。
- 无痕阅读独立运行时没有创建译文库。两次设置页试译均从普通窗口发起，普通当日汇总始终只有这两次。无痕页面的 10 次调用只计入会话，关掉最后一个无痕窗口后消失。重新打开并主动查词从 1 次起计。另用上方 D40 验证有普通缓存和两个无痕窗口时的行为。
- 逐次对照读者保存的配置、扩展本地和会话用量字段、同步存储、设置页 Web Storage 与 Cache Storage。保留受控结果，不保存测试个人资料或原始日志。此次检查未覆盖浏览器磁盘取证、系统日志、桌面 Chrome 原生菜单、真实网页或真实模型服务。

## 桌面 Chrome 补测

记录操作系统、浏览器版本、扩展版本和测试方式。用新建的隔离个人资料和本机模拟模型，避免更改日常浏览配置。对照[补修包实测](acceptance-v0.4.0.md#补修包的桌面复验)核实下列步骤，分别记录原生事件能否到达扩展和模型实际收到什么。不要直接调用后台处理函数来替代原生入口。

用 `TRANSHIN_TEST_CHROME=1 pnpm exec playwright test tests/e2e/access-removal.spec.ts tests/e2e/authorization.spec.ts` 可在已安装的桌面 Chrome 上重跑权限用例。夹具使用独立临时个人资料、无头模式和本机模拟模型，加载已构建的 `.output/chrome-mv3/`。省略变量时使用 Playwright 配套 Chromium。实验菜单的站点屏蔽与默认界面撤销临时网页访问分别记录。

同路径升级和 C31 双服务重启在常规套件中使用配套 Chromium。v0.3.0 在桌面 Chrome 157 上曾遇到传入 `--load-extension` 后夹具未检测到已加载的扩展，复验办法见下节。v0.4.0 各轮用[对应受测 ZIP](acceptance-v0.4.0.md#授权修订后整版复测)核对实际版本、重载、退出和重启。重启时只检查既有条目，不重装、不补授权。

从 v0.3.0 升级时，在 `fa63751` 保存两份配置和两项授权，设置独立划词、技术风格、多行提示词和词条。在原加载目录替换文件，用扩展管理页重新加载，等同 ID 的新后台激活后退出浏览器。重启同一资料，先核对授权、规则、空缓存、零用量和默认设置，再主动整页和划词。核对每个服务实际收到的内容。首版升级要按清单核对新增的 `contextMenus` 固定权限，单独比对用户曾授予的主机。

### Chrome 157 双服务重启复验

以下保留 v0.3.0 候选包和修复包的独立复验方法。重查历史记录时请在相应旧版的归档根目录中准备测试副本并核对旧版 ZIP。当前 [v0.4.0 复测](acceptance-v0.4.0.md#桌面复验方法)使用本版包及本版断言。只在副本中调整启动与重启准备，不改生产包、用例主体、请求与存储断言。无需旧版扩展或日常浏览器资料。

```sh
mkdir -p .output
copy=$(mktemp -d "$PWD/.output/check-157.XXXXXXXX")
cp -R tests playwright.config.ts "$copy/"
unzip -q .output/transhin-0.3.0-chrome.zip -d "$copy/chrome-mv3"
export TRANSHIN_C31_PATH="$copy/chrome-mv3"
```

1. 在副本 [extension.ts](../tests/e2e/extension.ts) 将 `production` 指向 `resolve(process.env.TRANSHIN_C31_PATH!)`。保持原有隔离资料、模拟代理、浏览器调试参数和 `loadAtStartup` 的工作线程激活检查，去掉 `--load-extension` 参数。仅运行下方 C31 筛选，确认 Chrome 主版本为 157。
2. 首次启动用 `chrome://extensions/` 开启开发者模式，等「加载已解压的扩展程序」可见。调用浏览器 CDP `Extensions.getExtensions` 确认目标尚未安装，再执行一次 `Extensions.loadUnpacked`，参数为 `{ path }`，路径取解压目录的真实路径。轮询同路径条目，记下 ID，要求 `enabled` 且版本 0.3.0。将「未找到则再次加载」改为断言失败。无痕用例的 [allowIncognito](../tests/e2e/privacy-windows.spec.ts) 此时只需确认开发者模式已开启，继续按原步骤打开无痕访问。
3. 在副本的 `restart()` 中记录 ID、扩展设置页取得的 `chrome.permissions.getAll()` 和 `chrome.extension.isAllowedIncognitoAccess()`。确认两个模型域为 `https://model.test/*` 和 `https://notes.test/*`。在扩展管理页点击「重新加载」，等同 ID 的新后台激活并核对原路径和启用状态，完全关闭浏览器。
4. 用同一资料重启，跳过初装步骤，只用 `Extensions.getExtensions` 读取既有条目。再次核对 ID、版本、路径和启用状态。在新设置页复读服务域、权限和无痕开关，关闭该页。前后值必须相同，每个用例全程只加载一次、只响应两次服务授权。保留重启后首次划词的原断言。

检查差异应限于上述两份副本的夹具准备。执行以下命令，测试产物保留在副本目录。执行前不要在该目录存放真实凭据或网页内容。

```sh
diff -ru tests/e2e "$copy/tests/e2e" || test "$?" -eq 1
TRANSHIN_TEST_CHROME=1 pnpm exec playwright test --config "$copy/playwright.config.ts" privacy-windows.spec.ts --grep 'two saved services' --workers=1 --output "$copy/test-results"
```

[实测记录](acceptance-v0.3.0.md#桌面-chrome-157)保留默认启动路径的前置失败及独立加载后的复验结论。

### 右键菜单

在独立桌面 Chrome 个人资料中加载生产构建，保存虚构配置并授权本机模拟服务。打开全新的合成网页，不打开面板。选中短语，右键点击「翻译选中文本」，核对服务只收到一次该短语，浮窗出现在当前文档。下一次选区旁应有一个按钮。分别核对独立划词和共用模型下的提示词范围。另开新文档，用单词 port 验证「我的术语」、语境义和复制内容。再对可编辑区域、跨隐藏节点的选区和菜单打开后已改变的选区复测，均应零请求。在设置中切换界面语言，核对英文菜单为 “Translate selected text”。若系统原生菜单不在 Chromium 的 UI 调试树中，单列手动结果或未测原因。

若需要区分右击和真正调用扩展，可在扩展设置页用 `chrome.scripting.executeScript` 向合成页的标签发出只返回 `true` 的探测，不读取正文。分别记录首次调用前、仅右击但未选菜单项、调用工具栏后和跨站导航后的执行结果，并核对 `chrome.permissions.getAll()` 返回的持久主机授权。该检查不能代替菜单点选或在原文档单独撤销临时权限。

### 快捷键、复制与权限

1. 在 macOS 用 ⌘⇧U 和 ⌘⇧Y，在 Windows 用 Ctrl+Shift+U 和 Ctrl+Shift+Y。使用两个未开过面板的文档，分别验证第一次主动划词与整页翻译。再次按整页键应恢复，零新增请求。Esc 仅关闭打开的划词浮窗。
2. 在 `chrome://extensions/shortcuts` 把划词改为整页键，核对实际冲突处理和「偏好设置」显示。解绑后检查旧键、选区按钮和面板。用合成文字核对「复制」内容，拒绝剪贴板权限后应能手动选择。
3. 在受限页调用检查提示。网页临时访问通过跨站导航测试，新文档不应出现旧按钮和译文。另在浏览器允许时单测当前站点拒绝或撤销。[站点屏蔽用例](../tests/e2e/access-removal.spec.ts)只在临时资料中开启 `chrome://flags/#extensions-menu-access-control` 并重启，经过 `chrome://extensions/sitePermissions` 禁止扩展访问合成网页。保持原文档，追加段落并划词，检查不再发送且按钮撤下。另可用模拟服务分别挂起整页和单词响应，屏蔽后切回原文档，观察连接是否中断，解除后是否未经操作就重发。此项仅代表实验菜单的站点屏蔽。模型权限在扩展详情中关闭，观察等待及在途工作停止。单独授权后仍应零正文请求，主动重试才发送。
4. 用同一路径、同一扩展 ID 从首版升级，验证自定义语言。升级后先试快捷键，若提示需要迁移或授权，观察完成前后均未发送正文，再主动触发。核对新请求的目标、模型和接收地址。
5. 从 v0.2.0 原路径升级并重启，保留两份模型、独立划词模型、自定义语言、授权与外观。核对版本、扩展 ID 与新规则默认值，升级本身零翻译请求。分别在新文档先用整页和选区键，再用面板和按钮。点击译文链接，检查真实目标、原网站事件和恢复后的输入值。

## 测试能证明什么

- [浏览器夹具](../tests/e2e/extension.ts)在独立个人资料加载真实扩展并触发工具栏，[授权助手](../tests/e2e/permission.ts)操作原生授权。用合成网页和虚构凭据，检查用户可见结果、请求内容和次数。保留真实存储、后台、通信与 DOM。
- [模型模拟服务](../tests/e2e/mockModel.ts)在本机代理处理 HTTP(S)，使用 OpenSSL 生成临时证书，不向真实供应商转发。测试启动参数仅供隔离测试使用。遇到失败先检查 Chromium 版本、OpenSSL、构建目录和回环监听条件。
- 首版的 13 项独立审查复测、桌面 Chrome 补测和六个网站抽样是额外检查。常规测试命令不包含当时的临时脚本。匿名网页抽样使用本机编号回声，验证位置、样式、链接、代码和恢复，不评价语义。方法及已知波动见[六站记录](acceptance-v0.1.0.md#公开网页兼容性)。
- 真实服务需要适用的授权、可用模型和调用条件。记录服务、模型 ID、鉴权方式、试译和人工核对，不记录密钥。缺少条件写明未执行及原因。真实模型测试可能计费。

验收时另记提交、运行环境、完整命令、通过数、失败或未执行项、生产目录与 ZIP 一致性、凭据检查范围。审查修复后对受影响场景复测。纯文档变更可核对引用、原始来源、决策与版本归属以及 Git 差异，不把历史测试结果记作本次执行。
