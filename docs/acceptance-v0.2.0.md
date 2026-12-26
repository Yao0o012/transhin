# Transhin v0.2.0 本地加载验收

2026-12-26 · [#16 规格与清单](specs/v0.2.0.md) · [#33 交付任务](https://github.com/jnyer/transhin/issues/33) · [审查与修复记录](reviews/v0.2.0.md) · [复测指南](TESTING.md)

> **请以[审查修复后复测](#审查修复后复测)核对当前本地加载包。** 下文至「数据检查与未执行项」保留初次验收的环境、结果和已知缺口。

本轮核验集成候选版 `46f3e3d7b67638cb37033f8aea02604d9de53030`（#17–#32 基线 `e50fc5f` 加版本修正）。**桌面 Chrome 新装和从 v0.1.0 升级均通过受控检查。** B02 原生右键、B10 当前网页临时权限的手动撤销和 B11 Windows 按键仍有验证缺口。以下记录适用于这次构建，独立于后续审查、合入及发布状态。

## 环境和复测命令

- macOS 27.3.1（26C91，arm64），Node.js 24.24.0，pnpm 11.25.0，WXT 0.21.5，Vitest 4.1.12，OpenSSL 3.2.0。
- Playwright 1.62.1 配套 Chromium 通道报告 Google Chrome for Testing 151.0.7922.34。桌面补测使用本机安装的 Google Chrome 157.0.8103.40。两者均无头运行，使用独立临时个人资料。
- 从干净工作树按锁文件安装，未复用其他工作树的 `node_modules`。首次沙箱内无法解析镜像地址，允许访问后下载 181 个依赖。先对 `e50fc5f` 执行下列构建及清单版本断言，实际为 0.1.0，断言失败。只改 [package.json](../package.json) 版本后复测通过。

```sh
pnpm install --frozen-lockfile --fetch-retries=1
pnpm typecheck
pnpm test
pnpm build
node -e "require('node:assert/strict').equal(require('./.output/chrome-mv3/manifest.json').version,'0.2.0')"
cp -R .output/chrome-mv3 .output/before-zip
pnpm zip
unzip -tq .output/transhin-0.2.0-chrome.zip
unzip -q .output/transhin-0.2.0-chrome.zip -d .output/unzipped
diff -qr .output/before-zip .output/chrome-mv3
diff -qr .output/chrome-mv3 .output/unzipped
shasum -a 256 .output/transhin-0.2.0-chrome.zip
TRANSHIN_UPGRADE_FROM=/private/tmp/transhin-v020-t17/.output/legacy-mv3 pnpm exec playwright test
```

复测时在空的构建目录执行，替换最后一行的旧版绝对路径。另按[首版重建步骤](TESTING.md#从首版升级偏好)从 `git archive b76a6ba` 在临时目录构建。离线安装缓存不足，按锁文件正常安装后构建成功。用 `diff -qr` 核实重新生成的目录与实际升级用的首版目录逐文件一致。

| 检查 | 本轮结果 |
| --- | --- |
| 类型与单元测试 | WXT 类型生成与 TypeScript 检查通过。Vitest 8 个文件、73 个用例全部通过。 |
| 生产目录和 ZIP | 构建、打包、压缩完整性检查均通过。打包前后及解压目录的 18 份文件一致，含 MV3 清单、图标与许可。ZIP 159,851 字节，SHA-256 为 `a86e79946a79ec7a07b3bdcd95e4a1ea427e32d8d211051de207d4349c972a88`。 |
| Playwright | 两个工作进程，150/150 通过，耗时 6.3 分钟，无失败或跳过。保留真实扩展、浏览器存储、权限、后台通信和 DOM。合成网页与虚构凭据只连接[本机模拟服务](../tests/e2e/mockModel.ts)。 |
| 桌面 Chrome | 从该 ZIP 解压后加载，分别复测首装及同路径升级。操作和限制见下文。 |

## 桌面 Chrome 补测

本轮另用临时脚本运行 `node /private/tmp/transhin-v020-desktop/smoke.mjs .output/transhin-0.2.0-chrome.zip /private/tmp/transhin-v020-t17/.output/legacy-mv3`。脚本未纳入仓库。它通过 CDP `Extensions.loadUnpacked` 加载和重新加载扩展，用 `Extensions.triggerAction` 打开工具栏面板，通过[浏览器 UI](../tests/e2e/browserUI.ts)向 BrowserWidget 发送按键并操作原生回环授权框。页面为本地提供的合成深色技术文档，免密模型仅监听 127.0.0.1。可按下列顺序与[桌面复测指南](TESTING.md#桌面-chrome-补测)手动重现。

1. 新建个人资料，保存模型，授权、获取列表并查看快捷键。只收到一次列表 GET。新文档不先开面板，选中 port 按 ⌘⇧U，收到该词与所在句，先显示「端口」再显示「港口」。按 Esc 收起，再选短语点击小按钮，仅发送短语。
2. 刷新后按 ⌘⇧Y，四处正文 4/4，行内命令保留。关闭面板，重建同文标题、追加重复段及一条 200 毫秒后改写的回复，仅请求最终回复，面板 6/6。暂停期间改写无派发，继续后 7/7（完成 6、跳过 1）。取消后新增正文不派发。按 ⌘⇧Y 恢复，当前正文 HTML 一致，输入值和链接事件保留。
3. 到 `chrome://extensions/shortcuts` 把划词改为 ⌘⇧Y。Chrome 清空整页绑定，偏好显示 Unassigned，按该键仅翻译短语。再清空划词绑定，两项都未分配，旧键无派发。按钮查词、面板整页 4/4 和恢复均可用。首装共 14 次翻译 POST（划词 4、整页单元 10）。
4. 另建个人资料，用首版保存模型和自定义目标 Icelandic。同路径替换并重新加载，扩展 ID 保持不变。重启后 ⌘⇧U 提示先载入偏好，面板显示 Icelandic。再次重启后 ⌘⇧Y 提示授权，单独授权仍零 POST。再次按键译完 4/4，面板恢复后刷新，再用 ⌘⇧U 查短语。五次 POST 均使用原模型和 Icelandic。
5. 选中短语并右击，网页收到可信 `contextmenu` 事件。Chrome UI 调试树前后均为 592 个节点，均找不到菜单项，无法点击原生菜单。未用内部函数替代。升级和首装 POST 均未检测到 Authorization、Cookie、Referer、来源网页域名、受保护标记或所查 HTML 标签。

## B01–B25 逐项核对

表内文件名对应 [tests/e2e/](../tests/e2e/) 下同名 `.spec.ts`，各场景可按[测试索引](TESTING.md#按行为定位用例)查找。通过指在上述受控环境中观察到相应行为。右键、平台和权限的不足单独标明。

| 场景 | 结果 | 可复核的操作与观察 |
| --- | --- | --- |
| B01 | 通过 | `selection-button` 新文档选字无按钮。开关面板两次后选字只出现一个按钮，悬停、复制和取消选择仅有页面 GET，零模型请求。 |
| B02 | 部分 | `selection-command` 新文档直接按划词键，浮窗对应本页，在途重复操作共一次请求，下次可用按钮。桌面 Chrome 同样通过。原生右键只验证到可信事件，菜单项点击与结果未验证。 |
| B03 | 通过 | `selection-word` 查 port 时仅带所在句，位置为 19。同词出现两次选第二个时位置为 25。先显示「端口」再显示「港口」等义项。分句不可靠时请求无句子、无位置，仅显示一般释义。 |
| B04 | 通过 | `selection-button`、`selection-word`、`selection-command` 覆盖短语、跨链接、两段带命令及目标语言单词。请求限定选区，空行分段，命令本地还原，原链接仍能跳转。 |
| B05 | 通过 | `selection-button`、`selection-command` 拒绝跨表单、密码、编辑器、隐藏节点、折叠、代码块、公式、嵌套控件等范围。空选区、伪造点击无派发。受保护标记未进入请求。 |
| B06 | 通过 | `selection-dialog` 窗边长结果可滚动，界面切换中英文、系统和指定明暗主题。Tab、Enter、空格可操作。真实浏览器剪贴板读回与结果一致，无按钮文案。浏览器拒绝时提示并允许手选。 |
| B07 | 通过 | `selection-dialog`、`selection-button`、`selection-word` 挂起后双击只发一次，换选区不被旧响应覆盖。Esc、点外部、关闭、隐藏、改写所在句、切文章均能使旧操作失效。浮窗关闭后网页可接收 Esc。 |
| B08 | 通过 | `upgrade-preferences`、`page-command`、`selection-command`、`selection-model` 从旧版保留模型、Icelandic 和外观。重启及两个标签页临时改选后，请求分别使用 Icelandic、Japanese、French。独立划词模型与共用模式可切换，改选本身无请求。 |
| B09 | 通过 | `selection-model`、`selection-dialog`、`page-selection` 缺配置、删除指定项均提示，不转发。无默认时可用明确的独立模型。改名保留任务，换密钥后旧任务不借新账户派发。 |
| B10 | 部分 | `access-removal`、`page-command`、`selection-command` 受限页提示、跨站失去临时访问、拒绝和撤销模型主机权限、再次授权后不重放均通过。主机获权不导致新文档自动出现按钮。未验证保持原文档时单独手动禁用网页临时访问。 |
| B11 | 部分 | `page-command`、`selection-command`、`reading-controls` 与桌面 Chrome 补测验证 macOS 两个建议键、改键、冲突和解绑。改选、暂停、等待或取消后，整页键仍只恢复。Windows 两个建议键仅核对清单。 |
| B12 | 通过 | `selection-button`、`selection-dialog`、`selection-outages` 在整页运行、暂停和取消后分别查词。畸形返回可单独重试，标记仅作文字，转义的虚构密钥不展示。划词不计入整页，关闭浮窗不影响任务，恢复无残留。 |
| B13 | 通过 | `viewport` 在文章中部启动，收到顺序为当前屏、下 0.5 屏、下 1.5 屏、上 0.25 屏、下 2.5 屏。页面无需滚动，远段也各有一份译文。 |
| B14 | 通过 | `viewport` 挂起首段后跳转、向上滚动和改变窗口高度。首段只写一次，下一请求来自新视区，随后向上预取。跨屏长段不拆开，插入译文引发换位后也按新布局派发。 |
| B15 | 通过 | `follow-reading`、`language`、`reading-controls` 空页或全为目标语言时零请求，面板等待。关闭面板、译完当前轮后新增的合格评论仍能翻译。空闲可暂停、取消和恢复。 |
| B16 | 通过 | [稳定时钟](../translation/stability.test.ts)每 200 毫秒修改一次，另一段先完成。最后变化后 999 毫秒未就绪，再过 1 毫秒仅最终版就绪。`follow-reading` 在浏览器核对实际请求及响应式展开。 |
| B17 | 通过 | `reading-versions`、`reading`、`reading-redraw` 在排队、退避、在途和完成后改写、替换、隐藏、折叠、删除。过期请求不再写回，失效的译文和失败提示撤下。重新可读的稳定版本可恢复或重新派发。 |
| B18 | 通过 | `reading-redraw` 模拟 GitHub 讨论页重建、删除译文、滚动和重开面板。相同输入共享一次成功请求，两个位置独立显示和计数。只改命令会区分输入，反复删除最终停止挂接，失败不会因重绘重置次数。 |
| B19 | 通过 | `mixed-reading` 动态加入简繁混排、外语标题、日期、列表、表格、编辑器、控件及行内命令。跳过简体主句、保留繁转简，命令不外发，深浅主题切换保持原结构。单段失败不影响其余译文。 |
| B20 | 通过 | `reading-versions` 依次观察 1/2、2/2、2/4。丙失败后完成 2、失败 1、跳过 1。重试时 3/4，最终 4/4，完成 3、跳过 1，页面三条译文。 |
| B21 | 通过 | `reading-controls`、`follow-reading`、`controls` 关面板仍跟进。切走时无新派发。手动暂停期间切回不自动恢复，继续后只发最新有效文字，重开面板见同一进度。 |
| B22 | 通过 | `reading-controls`、`navigation`、`outages` 改选后新增段沿用旧参数，确认重译才切换。稳定等待、在途和退避期间终止后旧请求不再写回。取消保留结果，恢复后表单值和链接事件保留。 |
| B23 | 通过 | `navigation`、`viewport` 普通锚点保留任务并按位置调序。路径、查询、路由片段、历史前进后退和刷新结束旧任务。授权期间换文章不误发，需重新主动翻译。 |
| B24 | 通过 | `selection-clock`、`selection-outages`、`outages` 临时失败最多两次自动重试。两个入口和试译跨标签共享限流期限。鉴权或余额异常停止相同配置版本，已完成结果保留，独立配置与新修订号可用。 |
| B25 | 通过 | `privacy-windows` 在普通窗口以及已允许扩展运行的无痕窗口查词、翻译短语和整页。仅指定主机收到必要数据，无来源页、Cookie、HTML 或私密标记。凭据仅出现在指定服务鉴权和受信任的模型存储。恢复、关闭及重启后检查存储，未发现正文、语境或译文。307 重定向未转发。 |

## A01–A13 回归

按[首版规格](specs/v0.1.0.md)复核现有功能，A06、A09 采用 [#16 的分期说明](specs/v0.2.0.md#further-notes)。以下结果来自本次运行。

| 场景 | 结果 | 证据与边界 |
| --- | --- | --- |
| A01 | 通过 | `first-run`、`preferences` 及桌面补测，首装、面板、设置和改选无自动翻译。 |
| A02 | 通过 | `model-catalog`、`custom-model` 双配置、默认切换、重启、密钥遮蔽与更换服务不带旧凭据。 |
| A03 | 通过 | `cloud-models`、`local-model`、`custom-model` 列表失败后手填，主动试译仅发固定示例，列表可读不保证试译。 |
| A04 | 通过 | 同上，另见 `reading`。核对兼容服务鉴权、免密回环、拒绝非本机 HTTP，页面指令不能修改收件地址。 |
| A05 | 通过 | `document`、`reading`、`viewport` 多屏、长段、标题、引用、嵌套列表与表格中每处译文对应原文。 |
| A06 | 通过 | `language`、`follow-reading` 目标语主句跳过，外语与繁转简派发。空页或全为目标语仍零请求，任务等待新增正文。 |
| A07 | 通过 | `reading`、`mixed-reading` 隐藏、输入、编辑和代码块标记不外发，命令、公式、日期和输入值保留。 |
| A08 | 通过 | `reading`、`mixed-reading` 已完成段先显示，明暗切换时继承排版，不透明度 0.85。 |
| A09 | 通过 | [结果校验](../translation/response.test.ts)核对多项乱序、缺失和重复。`retry`、`reading-versions` 核对逐段异常、标记文本、手动重试及失效原文。拒绝迟到结果，稳定新版本另计。 |
| A10 | 通过 | `controls`、`page-selection` 关面板不停止，切页后手动暂停仍有效，改选经确认才换任务，无重复译文。 |
| A11 | 通过 | `outages`、`selection-outages` 模拟超时、限流、鉴权、余额不足。重试上限、跨页停止和成功结果保留符合预期。 |
| A12 | 通过 | `controls`、`reading-controls` 及桌面补测，取消保留、恢复清理、迟到无效，网页交互及表单值不丢失。 |
| A13 | 通过 | `reading`、`access-removal` 受限页和拒绝模型授权有提示，无正文派发。原文档网页权限手动拒绝的缺口见 B10。 |

## 数据检查与未执行项

- 检查 Git 跟踪文件、生产目录、ZIP 解压文件、构建和测试输出、桌面补测脚本与记录。按常见密钥前缀、私钥头、鉴权头及测试凭据标记检索，并复核夹具、请求及新增文档。未发现真实凭据或私密正文。检测范围仅限上述材料，模式检索无法识别所有可能的敏感文本。
- B25 另核对浏览器控制台和异常、扩展 local/sync/session 存储、扩展页 localStorage/sessionStorage、IndexedDB 数据库名和 Cache Storage 名称。虚构密钥按设计在受信任的本地配置中明文保存。无痕窗口同样直连用户选择的服务，详见[数据流](PRIVACY.md)。
- 本次没有运行真实网页抽样，包括真实 GitHub。讨论页、逐字回复、混排和深色技术页均为受控样例。[首版六站结果](acceptance-v0.1.0.md#公开网页兼容性)只作历史参考。未获真实服务、凭据或付费调用授权，因此未联调，模拟响应不能证明翻译质量、供应商兼容性或实际费用。
- 尚需 [桌面 Chrome 补测](TESTING.md#桌面-chrome-补测)中的实际菜单点击和语言切换、Windows 按键、当前网页临时权限单独拒绝或撤销。未使用日常个人资料或物理键盘，未测试与操作系统快捷键的冲突或手动文件选择器。仅验收本地加载版，不涉及正式发布和上架。

## 审查修复后复测

2026-12-26 在同一 macOS 环境进行了两轮复测。升级起点仍是 `b76a6ba` 的首版构建。两轮使用独立的临时浏览器资料。第一轮沿用初验工作树的锁定依赖，第二轮从 `git archive 967f3f7` 在空目录重新执行 `pnpm install --frozen-lockfile --fetch-retries=1`。上方的 150 个 Playwright 用例和 159,851 字节 ZIP 对应审查前的候选版。

| 受测提交 | 类型检查和 Vitest | 全套 Playwright | 桌面 Chrome 157 |
| --- | --- | --- | --- |
| `973e807` | 类型检查通过，73/73 | 161/162 通过，1 项失败，7.1 分钟 | 从 ZIP 首装和同路径升级通过。 |
| `967f3f7` | 类型检查通过，73/73 | 163/163 通过，7.0 分钟，无失败或跳过 | 从 ZIP 首装和同路径升级通过。 |

本次核验的本地加载包 `.output/transhin-0.2.0-chrome.zip` 对应提交 `967f3f74a590d343c193ec03e67e5046a0c9bd3f`，共 161,093 字节，SHA-256 为 `81c69d1ca5766a9b34b4d26bf70c0b342ff40c16db2e96530b966c3999b44c48`。沿用[初验命令](#环境和复测命令)中从 `pnpm typecheck` 开始的步骤，构建备份和解压目录分别改为 `.output/final-before-zip` 和 `.output/final-unzipped`。ZIP 完整性和清单版本断言均通过，独立生产构建、打包时的构建及解压结果共 18 个文件逐一相同。与 `973e807` 的 ZIP 对照，解压后只有 `reader.js` 发生变化。校验值标识本次受测文件，重新打包时以文件内容核对。

**首轮失败与复测**　`973e807` 的 [B03/B05/B17](../tests/e2e/selection-word.spec.ts) 在选择跨裁切区域的文字后立即按划词键，等待“Select readable text”提示 5 秒超时。`967f3f7` 将这一步改为先等浏览器派发 `selectionchange`，再按快捷键。保留提示和请求内容断言。除全套复测外，另运行 `pnpm exec playwright test tests/e2e/selection-word.spec.ts --grep "cropped ancestors" --repeat-each=5 --workers=1 --output=test-results-crop`，5/5 通过（26.6 秒）。

### 新增回归范围

首轮审查修复增加以下 12 项浏览器用例。整版复测也重跑了初次验收表对应的 A01–A13 和 B01–B25 自动化场景。新增用例数与审查发现数分别统计。

| 场景 | 新增用例 | 检查重点 |
| --- | ---: | --- |
| [B10 网站访问](../tests/e2e/access-removal.spec.ts) | 1 | 同一文档中屏蔽站点后新正文不发送，按钮撤下。解除后不重放，再次主动划词才发送。 |
| [B03、B05、B17 隐藏文字](../tests/e2e/selection-word.spec.ts) | 1 | 零半径裁切、零缩放的文字不进入单词语境、跨界选区或整页请求。 |
| [B04、B05、B07、B12、B22 选区与整页](../tests/e2e/selection-button.spec.ts) | 5 | 子帧聚焦后拒绝顶层旧选区，拒绝跨越不可选文字的范围。双换行分段并保留命令。没有 DOM 事件的 CSS 隐藏也能关闭浮窗。整页重译保留有效的在途划词及其结果，恢复才关闭。 |
| [B17、B20 可读性](../tests/e2e/reading-versions.spec.ts) | 1 | 复选框切换 CSS 后撤下已隐藏段落的译文，新展开的段落稳定后才翻译。 |
| [B18、B20、B22 节点重绘](../tests/e2e/reading-redraw.spec.ts) | 3 | 清理延迟出现的旧译文副本，保留网站移入的控件、值和事件。网站改写译文后用已校验的结果修复。 |
| [B23 切换文章](../tests/e2e/navigation.spec.ts) | 1 | 不含斜线的 `#!article?id=2`、`#article?id=2` 也能终止旧任务。 |

独立复测发现 `973e807` 仍会发送零面积多边形裁切的文字，也会漏译经高度过渡展开的正文。`0104900` 和 `ea03b54` 分别修复这两种情况，扩充了上述隐藏文字用例，并为 [B17](../tests/e2e/reading-versions.spec.ts) 新增一例。用 `clip-path:polygon(0 0, 0 0, 0 0)` 完全裁切的标记未见于查词或整页请求，邻近单词不附所在句。初始高度和宽度为 0 的区域均未派发，CSS 过渡至可读尺寸后两段各翻译一次。浏览器用例合计比审查前多 13 项。

**已知限制**　对于 `clip-path`，只判断可解析的简单 `inset()`，圆形和多边形等复杂路径下的正文会被排除。用临时脚本 `node /private/tmp/transhin-t33-css.mjs .output/final-unzipped` 在 Chrome 157 中对照。一个覆盖 90% 宽度的多边形下有可见文字，确实未发送。相同页面中 `inset(0)` 内的文字正常翻译。单词 port 旁的零面积多边形未进入语境，模型仅收到该词，没有所在句或偏移。两段分别通过 `max-height` 和 `max-inline-size` 的过渡展开，各发送一次。恢复后未见译文残留。

### B10 站点屏蔽的修复前后

使用[站点屏蔽用例](../tests/e2e/access-removal.spec.ts)和临时观察脚本复测。命令为 `FLAG_UI=1 node /private/tmp/transhin-v020-access/probe.mjs .output/final-unzipped`。脚本只用于本次补测，按浏览器提示、文档、按钮和模拟服务收到的请求判断。复现步骤见[桌面补测指南](TESTING.md#快捷键复制与权限)。

1. 在独立 Chrome 157 资料中启用 `chrome://flags/#extensions-menu-access-control` 并重启。允许访问本机模型，翻译四段合成正文后，在另一标签页打开 `chrome://extensions/sitePermissions`，将 `https://reader.test` 加入「不允许使用扩展程序」。
2. **修复前**返回原文档并追加正文，等待 2.7 秒后 POST 从 4 增至 5。选中单词仍有一个按钮，点击后增至 6。此时快捷键已提示网页不可访问。
3. **修复后**返回原文档，导航次数为 0，`performance.timeOrigin` 未变。追加段落、选中文字后 POST 仍为 4，按钮和浮窗均为 0。使用划词快捷键只显示网页访问提示。刷新后仍拒绝。移除网站禁令，等待 1.8 秒仍为 4，主动再次按 ⌘⇧U 才增至 5。Chromium 151 的自动化另核对了从屏蔽到解除和重新发起全程不刷新的路径。
4. **屏蔽时仍有请求在途**　以 `KIND=page` 或 `KIND=selection` 运行 `node /private/tmp/transhin-t33-held.mjs .output/final-unzipped`，分别挂起整页首段和单词释义的 HTTP 响应。屏蔽后切回同一文档，回环服务观察到连接在响应完成前关闭，已无选区按钮或浮窗。追加正文、选字和解除屏蔽后，两个独立场景中各自的请求总数均为 1。主动按 ⌘⇧U 之后才各增至 2。全程未刷新。中断连接无法撤回已提交的请求。

**默认浏览器界面**　未启用实验菜单时，这两版浏览器的扩展详情仅列出已授权模型主机，没有当前网页的单独 `activeTab` 开关。站点屏蔽、跨站导航和模型主机撤权各有独立触发条件，不能据此确认默认界面单独手动撤销本页临时访问。

### 桌面补测与边界

按[桌面 Chrome 补测](#桌面-chrome-补测)重跑相同命令。首装共 1 次列表 GET、14 次翻译 POST，改键冲突、解绑、Esc、暂停及恢复均通过。首版同路径升级后扩展 ID 不变，迁移和授权均零 POST，5 次翻译 POST 均使用原模型和自定义目标 Icelandic。

**B02、B10、B11 仍为部分验证。** B10 的缺口见上文。B02 右击只观察到可信 `contextmenu`，调试树未列出可点击的原生菜单项。有头环境缺少 macOS 辅助功能访问权限，未更改系统权限。原生菜单的点击和语言切换仍未验证。B11 Windows 建议键仅核对清单。仍未验证物理键盘、真实网页、真实服务和付费调用。

按[数据检查](#数据检查与未执行项)重新检索跟踪文件、生产文件、ZIP 解压结果、构建与测试日志、补测记录。测试密钥字面量和页面保护标记只见于虚构测试与合成页面记录，未发现真实凭据或私密正文。验收限本地加载版。
