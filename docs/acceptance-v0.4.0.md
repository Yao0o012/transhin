# Transhin v0.4.0 本地加载版验收

[授权修订后整版复测](#授权修订后整版复测)使用 `d11c14a`。[授权测试修订](#授权测试修订)单列观察、试验和复测。[补修包 `de83977`](#补修包)、[首轮修复包 `454b731`](#首轮修复包)和[首轮候选 `0767f03`](#首轮验收)分别保留原始失败与复测记录。[两份审查及处理对照](reviews/v0.4.0.md)以 `396d1c9` 为受审提交。

## 首轮验收

2026-12-27，按 [#90](https://github.com/Yao0o012/transhin/issues/90) 和 [#58 的交付要求](specs/v0.4.0.md#性能对照与交付要求)复测。基线为 v0.3.0 `fa63751`，本次受测代码为集成提交 `0767f03`。本记录只覆盖本地候选包。修正提交 `44a5538` 和 `baadb98` 更新测试与观察方法，生产代码未变。后续审查、修复、合入 `main`、任务关闭和正式发布分别核对。

**结合原始全套和修正后的定向复测，112 项场景中有 107 项通过、5 项部分验证。** A 组 13/13、B 组 22/25、C 组 30/32、D 组 42/42 通过。B02、B10、B11、C13、C32 的[入口与平台缺口](#平台和入口缺口)仍在。

**原始候选有两项测试失败。** `0767f03` 的 Playwright 555 项中，553 项通过、2 项失败。更新测试后，[两份受影响文件](#任务停止和重绘回归复测) 15/15 通过，[独立性能对照](#独立性能复测与测试修正) 6/6 通过。新测试共 556 项，本轮未从头重跑这 556 项。

场景按规格编号统计，一项可以有多个用例，同一用例也可能支撑多项。复跑不增加场景数。表中「部分」给出具体缺口，文件短名对应 [tests/e2e](../tests/e2e) 下的 `*.spec.ts`，也可用[测试索引](TESTING.md#按行为定位用例)按行为定位。

[候选包](#候选包与复测命令) · [桌面 Chrome](#桌面-chrome-157) · [性能对照](performance-v0.4.0.md#整版候选复测) · [D 组](#d01d42-逐项核对) · [C 组](#c01c32-回归) · [B 组](#b01b25-回归) · [A 组](#a01a13-回归) · [材料与范围](#数据和材料检查)

## 候选包与复测命令

- **受测提交**　`0767f0395b8001590fd3ec20bc62dd6427c2f051`。从 Git 归档解出，按原锁文件离线安装。macOS 27.3.1（26C91，arm64），Node.js 24.24.0、pnpm 11.25.0、OpenSSL 3.2.0、WXT 0.21.5、Vite 8.4.6、TypeScript 6.0.3、Vitest 4.1.12、Playwright 1.62.1、配套 Chromium 151.0.7922.34。
- **安装和构建**　最初额外指定的临时 pnpm 缓存缺少 `chinese-conv`，离线安装失败。重新解出相同归档并用默认缓存，181 个包全部复用、下载 0。安装与打包前后 `pnpm-lock.yaml` 的 SHA-256 均为 `18f72b9627349f4ac75dbc0b7392f5116ff28fe323f45d53a302cd5898b56dcf`。`pnpm typecheck` 通过，Vitest 24 个文件、145/145 通过。
- **受测 ZIP**　`transhin-0.4.0-chrome.zip`，200,867 字节，SHA-256 为 `618670f2879dbd76a884137a67be59898f67b922aeb9e2ffb42e8d992669e639`。压缩完整性通过，解压后 19 个文件共 537,674 字节，与 `pnpm build` 和 `pnpm zip` 的生产目录分别逐文件一致。包含图标、许可证和 `manifest.json`。清单为 MV3、0.4.0，固定权限为 `storage`、`activeTab`、`scripting`、`contextMenus`，HTTP(S) 主机权限可选。
- **Playwright 全套**　14:45:36–15:12:50（UTC+08:00），27 分 14.41 秒。配套 Chromium 无头模式、两个工作进程、82 个文件，553 通过、2 失败、0 跳过、0 未运行、0 自动重试，退出码 1。三条升级路径、旧版首次快捷键均通过，`privacy-windows` 11/11、套件内的双版本性能检查 2/2。全程用隔离个人资料、合成网页、虚构凭据和本机 HTTP(S) 模拟模型。三条旧版路径分别使用从 `b76a6ba`、`517b651`、`fa63751` 按各自锁文件重建的生产包。结束后复核三份旧版、两份候选构建和 ZIP 解压件，共 111 个文件哈希未变。

以下命令可在持有相应提交和完整本机依赖缓存的仓库内复现。先安装匹配的 Chromium，首次联网安装依赖时去掉 `--offline`。实际整版运行复用了按同一方法准备的三个旧目录。[整版复测](TESTING.md#整版复测)说明如何替换受测提交。哈希只用于核对本次包，另行打包时应重新记录。复现原始失败的命令会返回非零状态，分段执行时保留同一终端中的临时路径和三个升级变量。

```sh
root=$(git rev-parse --show-toplevel)
run=$(mktemp -d)
previous="$run/previous"
export TRANSHIN_UPGRADE_FROM="$previous/b76a6ba/.output/chrome-mv3"
export TRANSHIN_UPGRADE_FROM_V020="$previous/517b651/.output/chrome-mv3"
export TRANSHIN_UPGRADE_FROM_V030="$previous/fa63751/.output/chrome-mv3"
(
  set -e
  mkdir "$previous" "$run/candidate"
  for ref in b76a6ba 517b651 fa63751
  do
    mkdir "$previous/$ref"
    git -C "$root" archive "$ref" | tar -x -C "$previous/$ref"
    (cd "$previous/$ref" && pnpm install --offline --frozen-lockfile && pnpm build)
  done
  git -C "$root" archive 0767f03 | tar -x -C "$run/candidate"
  cd "$run/candidate"
  pnpm install --offline --frozen-lockfile
  pnpm typecheck
  pnpm test
  pnpm build
  cp -R .output/chrome-mv3 "$run/production"
  pnpm zip
  archive=.output/transhin-0.4.0-chrome.zip
  unzip -t "$archive"
  unzip -q "$archive" -d "$run/unpacked"
  diff -qr "$run/production" "$run/unpacked"
  diff -qr .output/chrome-mv3 "$run/unpacked"
  node -e "const m=require('./.output/chrome-mv3/manifest.json'); require('node:assert/strict').deepEqual([m.manifest_version,m.version],[3,'0.4.0'])"
  shasum -a 256 "$archive" pnpm-lock.yaml
  pnpm exec playwright test --workers=2 --reporter=list
)
```

### 独立性能复测与测试修正

同一包另跑两版各三轮长文对照。首次 5/6，第三轮候选停用缓存时，服务记录 A、C、B、G，断言预期 A、B、C、G。未改动重跑 6/6。额外延迟 B 进入模型处理的时间，确认并发请求可以按 A、B、C 发出却按 A、C、B 到达。原失败样本没有派发端记录，不能还原当时的发送次序。

`44a5538` 仅调整性能用例，严格核对浏览器发出顺序与服务实收的每个批次、段落、组号和标识。受控错序与收件标识不一致的反例分别触发失败。生产目录逐字节未变，类型检查和 145 项单测再次通过。调整后独立三轮 6/6 通过。见[探针和每轮读数](performance-v0.4.0.md#整版候选复测)。合成 37 段长文冷读从 12 次请求降到 9 次，实发均为 34 段。候选重读 34/34 命中，零请求。只改第二节中句后 31/34 命中，仅发 1 批 3 段。关闭缓存后仍合批，同任务重复节仍只发一次。

在独立测试目录中沿用上节的 `root`、`run` 和 `TRANSHIN_UPGRADE_FROM_V030`。以下复测只替换测试版本，保留同一生产包。

```sh
mkdir "$run/comparison"
git -C "$root" archive 44a5538 | tar -x -C "$run/comparison"
cd "$run/comparison"
pnpm install --offline --frozen-lockfile
mkdir -p .output
cp -R "$run/unpacked" .output/chrome-mv3
pnpm typecheck
pnpm test
pnpm exec playwright test tests/e2e/performance.spec.ts --workers=1 --repeat-each=3 --reporter=list
```

### 任务停止和重绘回归复测

两项均在本版新增行为下复现旧判断失效。保留原始全套结果，另查旧断言与本版预期并复测。两项都没有改动生产代码。

| 原用例 | 首轮和原样复跑 | 复核方法 |
| --- | --- | --- |
| `reading-controls` 第 356 项，B09、B11、B22 | 更换密钥后才插入评论，面板为已停止，1/1、1 完成、0 取消，第 153 行等待 1 取消超时，未执行后续快捷键与删除模型检查。原样复跑 0/3，32.657 秒。 | [#87](specs/v0.4.0-tickets.md) 让原文档在配置修订后主动复核，失效任务停止接收新段。分别在暂停期间加入评论并等它排队，以及等任务停止后再加评论并留出完整的稳定时间。前者必须 1/2、1 取消，后者必须 1/1、0 取消。两者都保留原译文且没有新请求。再用快捷键恢复，主动重启后按新密钥和目标语言逐段核对收件，删除模型后再次恢复。 |
| `reading-redraw` 第 358 项，B18 | 两份同文使用相同命令，首处换命令后另添一份原命令。恢复后重读时，三处译文序号为 2、1、1，第 38 行要求 3、4、4，未执行后续 4 次收件检查。原样复跑 0/1，13.547 秒。 | 同任务先查两次，复用副本，只有改命令的位置补发。两种命令的外发占位文本相同，本地记录分开。默认开启时重读两次命中，总计 4 次查询，核对两条实际记录的使用时间、三处译文和命令，收件仍为两次。通过设置页停用缓存，重读必须得到 3、4、4，实收 4 次，缓存与查询数不变。 |

需要逐次核对服务收件顺序的重译使用一路并发。追加的缓存断言首次把带命令译文的存储值当作裸字符串，检查实际格式后改为精确比对仅含译文和命令占位符的 JSON。随后单项复测通过。

修正提交 `baadb98` 只改上述两份测试。任务停止分两种时序各重复两次，4/4 通过。补充检查 0 失败和最近使用时间后，用同一生产目录重跑两个完整文件，**15/15 通过，57.8 秒，0 跳过**。类型检查和 Vitest 145/145 再次通过。修正后的 `--list` 为 82 个文件、556 项。此次重跑覆盖受影响文件，未将其合计为另一次全套。

在上文的候选归档复现原失败时单独执行以下两条命令，预期分别失败 3 项、1 项。各用独立输出目录，保留首次失败现场。

```sh
cd "$run/candidate"
pnpm exec playwright test tests/e2e/reading-controls.spec.ts:130 --workers=1 --repeat-each=3 --reporter=list --output "$run/controls-before"
pnpm exec playwright test tests/e2e/reading-redraw.spec.ts:5 --workers=1 --reporter=list --output "$run/redraw-before"
```

修正复测继续沿用同一候选 ZIP 和旧版目录。

```sh
mkdir "$run/reading"
git -C "$root" archive baadb98 | tar -x -C "$run/reading"
cd "$run/reading"
pnpm install --offline --frozen-lockfile
mkdir -p .output
cp -R "$run/unpacked" .output/chrome-mv3
pnpm typecheck
pnpm test
pnpm exec playwright test --list
pnpm exec playwright test tests/e2e/reading-controls.spec.ts tests/e2e/reading-redraw.spec.ts --workers=2 --reporter=list
```

### 计量边界

开发期间 [#74](https://github.com/Yao0o012/transhin/issues/74) 观察到 Chromium 在复用连接收到 HTTP 408 时曾自行重发相同标识。扩展按交给 `fetch` 的每次尝试计量，无法核实浏览器内部多次重发的费用。本次用 HTTP 504 或挂起连接核对扩展重试，另查真实收件、标识和时间。服务报告值与本机估算分列，不能作为实际账单。

## 桌面 Chrome 157

在同一台 macOS 的已安装 Google Chrome 157.0.8103.40 上补测。使用同一 ZIP 的独立副本，重查 SHA-256 与 19 个生产文件。Chrome 用无头模式、每例新建的临时个人资料、一个工作进程。首轮 69 项通过，4 项在临时夹具中止。修正测试准备后，两组共 7 项全部通过。去重后 73/73，0 跳过，其中仓库原夹具 58 项、重载适配 9 项、单独探测 6 项。探测通过只认定观察到的现象。桌面补测数不与整版套件相加。

| 检查 | 结果与例外 |
| --- | --- |
| 授权、撤权、命令、隐私 | 原夹具 39/39。模型主机撤权中止三次在途请求，排队段未发。原文档站点屏蔽中止整页、独立划词与退避，解除或授权后未重放。另测缓存读取、最后复核、改选和换文，D42 的 18 项与 B23 的 1 项均通过。 |
| 首装与基本探测 | 4/4，含 D01、两种界面的右击探测及快捷键冲突。开启开发者模式，确认加载按钮可见及当前路径未安装，首次通过 `Extensions.loadUnpacked` 加载一次。打开面板保存配置、单独授权加载列表、选字，实收 1 次列表 GET、0 次翻译 POST。未通过系统文件选择器加载。 |
| v0.3.0 升级 | D02 通过。原 ID、同路径、两主机授权和修订号保留，新缓存为空，首次整页与独立划词分别到原服务，只有整页含启用的提示词。 |
| 更早升级路径 | 首轮 2/5。临时夹具额外要求首版升级后所有固定权限不变，3 项中止。对照旧清单，首版升级应增加 v0.2.0 引入的 `contextMenus`。改为精确核对这项新增及全部原主机授权、无痕开关后，整组 5/5。包含真实首版 3 项、模拟旧偏好并行迁移 1 项、实际 v0.2.0 升级 1 项。 |
| 双服务 | 普通、无痕、普通交换接收方 3/3。每轮整页模型收 7 次、独立划词模型收 8 次，共 2 次列表 GET 和 13 次 POST。管理页重载再退出重启，保留两项授权与无痕开关。缓存的 9 条、停用后 9 条、清空后 0 条及无痕留存见[逐项对照](TESTING.md#普通与无痕窗口的数据边界)。 |
| 访问详情与单词 | 首轮 1/2。临时探测用同名文本定位到隐藏列表项，改查可见详情页的一级标题和网站开关后 2/2。已获得临时网页访问时，详情仅列模型主机，未出现文章主机的单独撤权开关。第二个 port 由独立服务收到，偏移 25，释义与本地术语分列。 |

### 平台和入口缺口

| 入口 | macOS 实测 | 未验证 |
| --- | --- | --- |
| 原生右键菜单，B02、B10、C13、C32 | 中英文扩展界面各触发一次可信右击。页面收到 `contextmenu`，无翻译请求。右击前、按下、松开后各见 604 个 UI 节点，均未见菜单项 | 未点选原生菜单，无法确认文案、首次翻译及授权变化、菜单打开后改选、跨隐藏区拒绝和菜单查词复制。按钮与快捷键验证单列。 |
| 网页和主机权限，B10、C32、D42 | 首次调用前、仅右击后、工具栏调用后和跨站导航后，脚本探测依次拒绝、拒绝、允许、拒绝。持久主机仅 `model.test`。另测模型撤权与实验菜单屏蔽站点 | 默认界面原文档单独撤销 `activeTab` 未测。D42 用模型撤权、站点屏蔽和跨站作为各自的实测条件。 |
| 快捷键，B11 | 浏览器窗口合成 ⌘⇧U 和 ⌘⇧Y，通过 Chrome 命令进入扩展。改为 ⌘⇧7、⌘⇧8，给划词分配冲突键后整页键清空。两项解绑后按旧键无请求，按钮仍可用 | 未用实体键盘。桌面单词探测未操作系统剪贴板，复制另在配套 Chromium 检查。 |
| Windows 及其他平台 | Windows 仅核对清单的 Ctrl+Shift+U 和 Ctrl+Shift+Y | Windows、Linux 和其他平台无实机菜单、键盘、权限或升级结果。 |

**有界面的右击补测**　在同一台 macOS 的桌面 Chrome 157 使用同一候选 ZIP，中英文各新建一份资料。右击前、按下约 200 毫秒、松开约 200 毫秒和 1,300 毫秒，UI 调试树均为 615 个节点，未找到菜单视图、标签或网页辅助功能树的菜单角色。右击后 `RenderViewContextMenu.Shown` 直方图出现 9 个采样计数，无法据此判断具体菜单项或点击。两轮都收到了可信右击，翻译 POST 为 0。未完成原生菜单点选，这两项诊断不并入 73 项。

### 桌面复验方法

使用[桌面补测步骤](TESTING.md#桌面-chrome-补测)和上节的候选解压目录、三个升级变量。下列两组在原始归档执行，各用独立输出目录。保留测试页面、模拟代理、真实授权和收件断言。

```sh
cd "$run/candidate"
TRANSHIN_TEST_CHROME=1 pnpm exec playwright test --workers=1 --reporter=list \
  authorization.spec.ts access-removal.spec.ts privacy-windows.spec.ts \
  selection-command.spec.ts page-command.spec.ts usage-incognito.spec.ts \
  --grep-invert 'two saved services|migration and granting|direct invocation loads' \
  --output "$run/chrome-native"
TRANSHIN_TEST_CHROME=1 pnpm exec playwright test --workers=1 --reporter=list \
  dispatch-validity.spec.ts dispatch-reselection.spec.ts navigation.spec.ts \
  --grep 'D42|a service grant cannot forward' --output "$run/chrome-dispatch"
```

升级和双服务持久性检查另用测试副本。按[Chrome 157 的重启办法](TESTING.md#chrome-157-双服务重启复验)调整装载和重启准备，本版无痕开关的准备位于 `extension.ts`。首次启用开发者模式后，后续用例只断言已启用。运行 `upgrade-performance`、`privacy-windows` 中的 `two saved services`、`upgrade-styles`、`upgrade-preferences` 和两个命令文件中的 B08、C01。实际升级时趁浏览器运行替换原路径文件，通过管理页重载，等同 ID 的新后台激活，再完全退出并重启。重启只查 `Extensions.getExtensions`，核对 ID、路径、0.4.0、启用状态、主机和无痕权限，不重装、不重新授权。首装、右击、访问探测和按键冲突按上表步骤单列。临时脚本、夹具差异和失败日志没有进入发布目录。

## D01–D42 逐项核对

原始要求见 [v0.4.0 清单](specs/v0.4.0.md#v040-验收清单)。用例通过表示在下面列出的输入、环境和操作下观察到相应结果。时间、故障和超大缓存的检查中使用受控时钟、临时存储和本机模型。

### 首装、配置与升级

| 编号 | 结果 | 操作与观察 |
| --- | --- | --- |
| D01 | 通过 | `cache`、`batch`、`concurrency`、`quota`、`usage` 与桌面首装核对空缓存及零用量。普通缓存开，7 天、100 MB。每批 10 段和 2,000 码点，云端 3 路、回环 1 路。上限 50,000 和 200,000 Token。保存、授权、选字均无翻译。 |
| D02 | 通过 | `upgrade-performance` 从实际 0.3.0 原路径升级并重启，扩展 ID、两配置及修订 1 和 0、两项授权、独立划词、Icelandic、深色中文、技术风格、多行提示词与词条均保留。首次主动整页和划词分投各自服务。升级本身无外发。 |
| D03 | 通过 | `batch`、`concurrency-settings`、`quota`、`performance-settings` 检查中英文键盘操作、浅色、深色及系统外观。空白、零、负数、小数、超出范围及非安全整数保留草稿，错误字段获焦。有效值重启保留，恢复默认不清账或请求模型。 |
| D04 | 通过 | `performance-settings`、`cache-control` 两页分别提交不同字段，互不覆盖。同字段报冲突，重新读取后才可改。填满存储时保留输入和生效值。腾出空间后可重试。延迟的旧摘要不会覆盖新值。 |

### 缓存命中、失效与清理

| 编号 | 结果 | 操作与观察 |
| --- | --- | --- |
| D05 | 通过 | `cache-groups` 两节各三段，首读两批，恢复和重启后六处命中。只改第二节中句，第一节仍可读，仅增一批三段和 150 Token。 |
| D06 | 通过 | `cache-groups`、`concurrent-reuse` 区分端口和商店语境。原位重绘保留，换章节、组序、组内位置或来源重新匹配。无上文的单发结果不能替代组内译文。 |
| D07 | 通过 | `cache`、`cache-direct`、`cache-word` 改名、未启用提示词和其他目标专用词条保留命中。改目标含简繁与自定语言、凭据、服务、模型、风格、启用正文或适用词条后重新发送。删除再建同名配置取不到旧结果。改选本身无请求。 |
| D08 | 通过 | `cache-rich` 两个同名链接及嵌套格式回放时使用当前位置的原目标。仅换址仍命中，无预取。命令空白、词界断点、格式类别与范围改变会失配。还原后移入的控件、值和事件保留。 |
| D09 | 通过 | `cache-word` 按所在句、偏移、整词或部分词区分释义，换界面语言后重建标签和本地术语。邻句不外发。`cache-direct` 以完整选区区分直译与查词，共用和指定同一配置分开，后者不带提示词。复制与浮窗一致。 |
| D10 | 通过 | `cache-groups` 三段仅甲丙成功时，重读先显示甲丙，只补乙，乙按单发保存。原位置消失时只接受有效副本。关闭划词、改变选区、隐藏唯一接收处或取消时，迟到译文不入库，已发请求仍结算。 |
| D11 | 通过 | `cache-retention`、`cache-rich`、`batch-retry` 清除旧版本、错误计量和命令损坏项。格式单独损坏退为纯文本。模型标记没有执行。原始及转义的虚构凭据回显拒绝整包，未展示或缓存。 |
| D12 | 通过 | `cache`、`cache-retention` 受控时间在写入后 604,799,999 毫秒命中，写入时间不动。跨春季时差的两个时刻相隔 168 小时，满期及重启后条目清除，重读重新请求。 |
| D13 | 通过 | `cache-retention` 真实 IndexedDB 验证无效、过期、同键替换与双窗口并写。100,000,000 字节恰好可存，多 1 字节淘汰最久未用项，写入失败回滚。[计量单测](../cache/entry.test.ts)另测超大单条放弃且保留原记录。 |
| D14 | 通过 | `cache-control`、`cache` 停用保留未过期项并停止跨任务复用，任务内仍去重。取消清空不删，确认清空后为空。延迟读取和写入、关闭再开启都不能让旧结果回填。重启后无存量译文，已显示结果和用量保持。 |
| D15 | 通过 | `cache-control`、`cache-retention`、`usage-recovery` 读失败显示提示，仍检查权限和余额。写失败不撤下译文或补发，清理失败不会报成功。缓存数据库打不开时仍可关闭。 |

### 批量、并发与任务控制

| 编号 | 结果 | 操作与观察 |
| --- | --- | --- |
| D16 | 通过 | `context`、`batch` 同屏 4 短段按 3、1 同批，10 段按 3、3、3、1 同批，11 段先 9 后 2。调低至 2 段后逐批不超 2。模型倒序返回仍按原位置显示。 |
| D17 | 通过 | `context` 规整空白、含 emoji 的行内命令按原字面量计，600+700+700 可合批，多 1 码点末段独发。`batch`、`quota-groups` 验证 2,001 码点单段保持完整，服务拒绝时提示，额度不足不发。 |
| D18 | 通过 | `context`、`follow-reading`、`glossary` 标题、评论、引用、列表项、单元格、代码、隐藏或本地项均能隔开相邻段。每 200 毫秒改写中段，两侧先发。最后改写后 999 毫秒未发，满 1,000 毫秒才可发。空页等待。`dispatch-validity` 读缓存时降至每批一段，两段改为单发。`dispatch-reselection` 授权检查时隐藏中段，两侧照常完成。 |
| D19 | 通过 | `viewport` 分别挂起一路和三路，跳锚点后反向滚动、调整视口，放行后优先补入新屏两段，再预取前方两屏，最后覆盖远段。滚动位置未被扩展改动。长文的并发收件波动及复测见[性能对照](performance-v0.4.0.md#并发收件与实际派发)。 |
| D20 | 通过 | `page-concurrency` 四批各四段，前三路在途时第四批未发。只放第二批，先显示该批四处，第四批补位。第一和第三仍在途，峰值 3。按反序放行后 16 处各一份译文。 |
| D21 | 通过 | `concurrency` 两窗口的整页、划词、单段重试和试译共享同一配置名额。默认云端峰值 3，HTTP(S) 回环含 IPv6 为 1。独立配置可继续，新修订的名额不受旧连接完成影响。 |
| D22 | 通过 | `concurrency`、`dispatch-reselection` 从三路降为一路不打断已有连接，升至两路等待项补位。主动操作与两篇正文轮流派发。切走页暂停新发，切回重新核对。关闭排队项及时撤回。 |
| D23 | 通过 | `batch-retry` 对照多组乱序、缺失、重复、陌生及前次标识、不可见正文、跨段借用和坏范围。仅格式不可信保留纯文本。截断整包拒绝，独立批次继续。双击重试只实发对应一段一次，标识更新。 |
| D24 | 通过 | `concurrent-reuse`、`context-reuse` 等价三段组共用实发，原位置消失后有效副本接收，链接按位置重建。末次尝试中重现或结束后新增副本都不能取得第 4 次机会。 |
| D25 | 通过 | `group-outages` 在限流退避中暂停切页，交换删除中段和原位替换末段的次序，再连续替换、追加和滚动。两种顺序都只跳过 1 处、保留 6 处待处理。继续后缺口分开重试，末段的 503 退避让其他批次先行。`concurrent-reuse` 原位替换保留退避期限和剩余两次机会。移到另一节后按新语境处理。 |
| D26 | 通过 | `concurrent-outages`、`concurrency`、`outages` 核对传输超时、仅本批延后的普通退避、不同限流截止时间与硬停止。等待不扣尝试。鉴权或余额失败停止同一修订的排队和暂停任务，主动试译不能清除更晚的停止。HTTP 408 的限制见[计量边界](#计量边界)。 |
| D27 | 通过 | `dispatch-stop`、`dispatch-reselection`、`reading-controls` 关面板继续，切回不解除手动暂停，暂停仍接收有效在途结果。取消、恢复、换文或重译终止旧队列、在途及退避。取消留译文，恢复保留网站输入值及事件。 |

### 用量、额度与恢复

| 编号 | 结果 | 操作与观察 |
| --- | --- | --- |
| D28 | 通过 | `usage-actions` 三段首读、全命中重读、查词和试译后，今日 1 页、6 段、1 次划词、1 次试译。3 次模型请求，缓存 3 次命中、7 项查询。本页 175，今日输入 150、输出 37、合计 187 Token。列表零增量。 |
| D29 | 通过 | `usage-reading`、`usage-actions` 纯保留无新增，指定译法显示才计段。等价副本逐位置计段，共享一次调用。重挂或隐藏后重现不再计段，跟随副本无额外查询。失败后重试成功只计一次阅读结果。 |
| D30 | 通过 | `usage`、`usage-estimate` 和[数值单测](../usage/tokens.test.ts)核对 40+10、仅总数 50、总数 50 加输入 40。均结算 50，分别列两项、未拆分和差值。非法或缺失项按报文复算，可靠分项优先于冲突总数。译文无效仍计服务用量。 |
| D31 | 通过 | `usage-interruption`、`usage-estimate` 断开、25 秒超时和成功分别结算，前两次按估算，最终只完成一段。未发撤回退还预留，已发后关页或恢复仍结算，缓冲的可靠报告只校正原尝试。 |
| D32 | 通过 | `quota-actions`、`usage` 同一文章的划词、整页、改模型、重译、追加、锚点和恢复后重启共用本页用量。路由换文和刷新分别另计，今日累计。关闭单项和再次启用均不清账。 |
| D33 | 通过 | `quota`、`quota-groups` 保留完整消息重新估算。单页或每日恰好相等可发，少 1 或两项都缺时均不遗留预留。八段只够前三段或前六段就只发对应完整组，继续后只发尾部。 |
| D34 | 通过 | `quota-competition`、`quota-actions` 两窗口不同配置共享 10,000 上限，已用 7,000 后，先预留 2,000，下一笔 1,500 等待。结算 1,000 后可发，结算 3,200 则超出 200，后者不发。试译与划词对调先后，受阻操作不自动重放。 |
| D35 | 通过 | `usage-midnight`、`usage-recovery` 已发请求归发送日，跨午夜才取得名额的按新日核对。原文章累计不清，已暂停任务不自动继续。重开面板、重启后台后仍核对日期。[受控日历](../usage/calendar.test.ts)覆盖夏令时 23 和 25 小时日。 |
| D36 | 通过 | `quota-groups`、`quota-competition`、`quota` 单页、每日或两项不足均明确提示。限额用尽后缓存、术语和副本仍可交付。手动暂停或切页仍优先。调整后主动继续只发有效余项，取消后不再派发。 |
| D37 | 通过 | `quota-actions` 单页用尽也限制独立划词，试译仍可仅用每日额度。每日不足时试译受阻。提高上限不解除服务限流、余额或鉴权停止，修复后试译成功仍保留本机用量。 |
| D38 | 通过 | `usage-recovery`、`usage`、`usage-incognito` 与[并发单测](../models/concurrency.test.ts)分别在排队、预留、实发及结算后停止后台或重启浏览器。确定未发释放，无法确认的到期按预估结清。无自行重发、重复扣款或永久占位。 |
| D39 | 通过 | `usage-recovery` 填满存储，另在返回后触发读写失败。无法核算时阻止受限派发，提示统计可能不完整。已收译文仍可读，恢复后补结算一次，继续仅发送剩余有效正文。 |

### 权限与隐私

| 编号 | 结果 | 操作与观察 |
| --- | --- | --- |
| D40 | 通过 | `usage-incognito` 两个无痕窗口读同文，普通三类缓存均未命中或更新。重启后台仍共用无痕临时额度。关闭最后一个后清除，立即重开也不接收上次会话回执。普通统计分开，服务名额和账户停止共用。 |
| D41 | 通过 | `privacy-windows` 两个服务互换角色并重启。逐次核对请求、控制台、IndexedDB 键值、扩展各存储区和 Web Storage。控制台无虚构凭据泄漏，统计未保存阅读内容。网页、内容脚本和面板通过公开消息无法枚举缓存或读取密钥。该项不证明受信任扩展页彼此物理隔离。 |
| D42 | 通过 | `dispatch-validity`、`dispatch-reselection`、`authorization` 在等缓存、排队、最后确认、已发和退避中分别改原文、规则、凭据、文章或撤销服务授权。无旧回放、误投或自动重放，已发仍结算。独立撤销网页临时访问的缺口见 B10、C32。 |

## C01–C32 回归

按 [v0.3.0 规格](specs/v0.3.0.md#v030-验收清单)检查翻译质量与控制。本版 C16 将组数和请求次数分开，C23 在恢复后重新发起时允许跨任务命中。C31 和 B25 在普通窗口按开关与清空状态分别核对。其余仍按原位置、正文范围和恢复后交互判断。

### 设置、术语和选区

| 编号 | 结果 | 操作与观察 |
| --- | --- | --- |
| C01 | 通过 | `upgrade-styles` 原路径从实际 0.2.0 升级，保留扩展标识、两配置与修订、两主机授权、独立划词、Icelandic 和中文深色。首次通用风格，提示词和术语为空。 |
| C02 | 通过 | `translation-styles` 在两种语言与三种外观下用键盘选择风格。相同文字的四种翻译要求各异。切换及单独授权不译，列表和试译未带风格。 |
| C03 | 通过 | `page-rules` 两个标签分别跟随全局和指定学术风格、停用提示词。仅改选零请求。恢复原文保留文档临时值，刷新回到默认。 |
| C04 | 通过 | `page-rules` 区分当前任务与待用选择。重试及追加正文仍用原规则。快捷键恢复，只有确认重译才替换任务，独立划词仍可接收结果。 |
| C05 | 通过 | `prompts`、`page-rules` 核对多行提示词、改名和重启后的默认项。删除确认后不自动启用其他提示词，原显式选择需重选。 |
| C06 | 通过 | `rule-editing`、`glossary`、`prompts` 拒绝空白、重复和缺失译法，错误字段获焦。独立编辑可保存，同项过时会提示。存储写满后保留草稿和原值，修正可保存。 |
| C07 | 通过 | `rule-changes` 在暂停、空闲、在途和退避中改规则。改名或其他语言词条保留任务，改生效正文或适用术语停止派发，已显示段落保留。 |
| C08 | 通过 | `glossary` 搜索、修改和重启后，简中与日文的同一原词使用不同译法。其他语言不误用，保留原文项和命令不变。 |
| C09 | 通过 | `glossary` 与[匹配测试](../glossary/protect.test.ts)核对规整冲突、大小写、最长词组和词界。port 不误中 support 或 portal，译法不递归替换。 |
| C10 | 通过 | `glossary`、`selection-rules` 连续中文、等价字符和跨强调均按边界处理。纯术语可不发请求，纯保留不重复显示，本地选区结果可复制。 |
| C11 | 通过 | `prompts`、`glossary` 网页指令和冲突提示词不能改投其他服务、改输出协议或覆盖本地指定译法。未启用提示词和完整词表未外发。 |
| C12 | 通过 | `glossary`、`group-retry` 测乱序、原文仿冒标记、跨段借用、缺失和截断的保护标识。受损段独立失败，完整段仍可读。 |
| C13 | 部分 | `selection-terms` 与桌面探测在新文档用快捷键查第二个 port。仅独立模型收件，偏移 25。界面单列「我的术语」，按钮另测词界及复制。原生菜单未点选。 |
| C14 | 通过 | `selection-rules`、`rule-changes` 选区内链接、空行及命令逐段保留。只有共用模式带启用提示词。显式指定同一模型也省略，改选后旧操作不能重放。 |

### 上下文、控制与失败

| 编号 | 结果 | 操作与观察 |
| --- | --- | --- |
| C15 | 通过 | `context` 三段共同提供语境，逆序返回时逐标识对应原文。下一节仍在途时首三段已可读。 |
| C16 | 通过 | `context` 同屏四短段的组号为 1、1、1、2，**两组同一请求**。2,000 码点的边界及超长单发见 D17。12 处完整显示。 |
| C17 | 通过 | `context` 标题、不同文章、评论、引用、表格、列表及代码不跨界拼接。横向部分裁切、零尺寸、缩放和内缩路径下未发隐藏文字，普通滚动区的屏外文字仍可译。 |
| C18 | 通过 | `viewport` 锚点跳转及反向滚动后按新视区、向前两屏及其余位置顺序选择。批次不混优先范围，无重复派发。 |
| C19 | 通过 | `follow-reading`、`group-versions` 初始无正文时等待。更新中段不延迟两侧，取最后一次稳定版本，排队中段被移除后不跨空缺重组。 |
| C20 | 通过 | `group-retry` 重复乙和陌生 ID 不影响甲丙。2 完成、1 失败。重试只发乙，成功后 3 完成。移走的重试入口不可用。 |
| C21 | 通过 | `group-retry` 破损 JSON、错误顶层或截断均不用残片，各位置仍可单独重试。原样或转义密钥回显整包无效，独立批次继续。 |
| C22 | 通过 | `group-versions` 三段在途改写乙并隐藏丙，仅甲接收。新乙重新计入，丙重现后单独处理，最终完成 3、跳过 1。 |
| C23 | 通过 | `context-reuse` 三组三段中两组等价，端口和商店语境分开，实发两批，九处完成。恢复后再次翻译，**开启缓存时总请求仍两次**，两个副本仍保留各自链接。停用后重新发送见 D14。 |
| C24 | 通过 | `group-versions`、`navigation` 关面板跟进不断，手动暂停跨切页保留。恢复、终止或换文后无旧结果覆盖。继续只发当前版本。 |
| C25 | 通过 | `group-outages` 两种替换次序均保持原位段的尝试次数。限流后首次重试至少等待 3 秒，503 后再隔至少 1 秒，其间其他可派发段能完成。账户停止跨入口生效。 |

### 格式、恢复与权限

| 编号 | 结果 | 操作与观察 |
| --- | --- | --- |
| C26 | 通过 | `inline-formats`、`glossary` 逆序还原强调、斜体、删除线、键名、命令和同名链接，核对复制字面量、嵌套和组合字形边界。 |
| C27 | 通过 | `translated-links` 相对路径、基址和锚点按当前原文核对。仅点击才访问，改址后旧目标失效，下载和危险协议退为文字，原网页事件保留。 |
| C28 | 通过 | `inline-formats`、`translated-links` 错位、交叉、越界、切开字形等格式错误退为完整纯文本，不重发。模型标记未执行。缺命令的段落仍失败。 |
| C29 | 通过 | `technical-layout` 明暗 320 像素窄屏下的 Flex、Grid、嵌套列表和表格可读。网站隐藏行内译文时退回纯文本。原输入值和键盘交互保留。 |
| C30 | 通过 | `rich-redraw` 嵌套译文节点被移出或复制，自动修复不超过三次。取消后再挂回副本，面板和快捷键都能恢复，保留移入的控件、文字、输入和事件。 |
| C31 | 通过 | `privacy-windows` 普通窗口开启缓存时只存允许的合格译文和必要元数据。实查 9 条，停用仍为 9 条，确认清空后为 0。关闭且清空后及无痕环境保持零持久译文。两端分别 7、8 次收件，其他目标 0。 |
| C32 | 部分 | `authorization`、`access-removal`、`dispatch-validity` 授权期间换选择、撤权、重定向、退避和单独再授权均无误投或旧请求重放。原文档站点屏蔽已测，默认界面单独撤销临时访问未测。 |

## B01–B25 回归

对照 [v0.2.0 清单](specs/v0.2.0.md#v020-验收清单)。需要确定串行先后的场景使用默认一路的回环服务。页面控制、重复段和动态计数另有默认三路并发与缓存命中的交叉检查。

| 编号 | 结果 | 操作与观察 |
| --- | --- | --- |
| B01 | 通过 | `selection-button` 首次调用前没有选区按钮。重复开关面板后只有一个，选字、复制或取消选择无翻译请求。 |
| B02 | 部分 | `selection-command` 新文档首次快捷键直接翻译，重复触发只发一次，后续选择可用按钮。两种界面的[右键检查](#平台和入口缺口)都未实际点选原生菜单项。 |
| B03 | 通过 | `selection-word` 重复词按本句偏移 19、25 分开查义，无邻句。语境不可靠时只发送单词，展示一般释义。 |
| B04 | 通过 | `selection-button`、`selection-rules` 选区跨链接和多段时保留空行与命令。原链接可用，目标语言单词仍可主动查义。 |
| B05 | 通过 | `selection-button`、`selection-word`、`selection-command` 拒绝空选、伪造操作、隐藏裁切、编辑器、控件、公式或代码块等不合格范围，均无模型请求。 |
| B06 | 通过 | `selection-dialog` 视区边缘的长结果可用键盘滚动，双语与主题随设置变化。复制值与浮窗一致。剪贴板拒绝时仍可手动选择。 |
| B07 | 通过 | `selection-dialog`、`selection-word` 快速连点不重发。换选区、原句改变、收起或导航后，旧响应不会重开或覆盖新浮窗。 |
| B08 | 通过 | `upgrade-preferences`、`page-command`、`selection-command` 走首版升级，迁移或授权后不补发。重启保留 Icelandic，两页临时改用日语和法语互不影响。`selection-model` 另核对指定和取消独立划词配置。 |
| B09 | 通过 | `selection-model`、`page-selection` 删除指定配置不改投，缺默认项仍可使用独立模型。改名保留操作。[改密钥时的任务停止与重译](#任务停止和重绘回归复测)另核对接收方和目标。 |
| B10 | 部分 | `access-removal`、`authorization` 主机授权不自动获得网页访问。受限页拒绝、模型撤权、跨站导航与实验站点屏蔽都已验证。默认界面单独撤销当前文档临时访问未测。 |
| B11 | 部分 | `page-command`、`selection-command` 通过 macOS 浏览器窗口合成按键复测首次调用、恢复、改键、冲突与解绑。实体键盘与 Windows 未实测。 |
| B12 | 通过 | `selection-dialog`、`selection-outages` 整页运行、暂停或取消时仍可查词。单独失败可重试，密钥回显与脚本不会进入可执行结果。 |
| B13 | 通过 | `viewport` 按屏内、前方两屏、其他已加载正文派发。五处各显示一次，页面无自动滚动。 |
| B14 | 通过 | `viewport` 锚点、反向滚动、缩放和译文重排都影响后续派发。跨屏长段完整，已在途内容不因换位重复。 |
| B15 | 通过 | `follow-reading`、`language` 空白和全目标语言页面保持零请求，任务显示等待。关面板或空闲后仍能处理新增评论。 |
| B16 | 通过 | `follow-reading` 和[稳定时钟](../translation/stability.test.ts)每 200 毫秒更新一段，确认 999 毫秒与满 1 秒的差异。其他稳定段可独立完成。 |
| B17 | 通过 | `reading-versions`、`reading` 改写、替换、删除、折叠和样式隐藏后撤销旧排队和退避，不接收过期响应。重现后重新判断原文。 |
| B18 | 通过 | `reading-redraw`、`rich-redraw` 合成讨论页重建标题和评论，同文按位置计数，命令不同重新匹配。重复移除生成物不会无限写回。跨任务复用与停用时重发见[重绘复测](#任务停止和重绘回归复测)。 |
| B19 | 通过 | `mixed-reading` 新增的简繁混排、标题、列表和表格保留原文及命令。过滤控件，明暗样式可读，单段失败不影响邻段。 |
| B20 | 通过 | `reading-versions` 位置改写后总数增至 4。失败时 2 完成、1 失败、1 跳过。重试回到 3/4，成功后 4/4，三处可读。 |
| B21 | 通过 | `reading-controls`、`controls` 关面板后任务仍继续。切页暂停新请求，切回保留手动暂停。重开面板进度正确，继续只发当前有效正文。 |
| B22 | 通过 | `reading-controls`、`navigation`、`outages` 改选不替换已有任务。在等待稳定、传输或退避时停止，旧操作不再派发和写回。恢复不影响原表单。[排队与停止后新增](#任务停止和重绘回归复测)分别核对取消数。 |
| B23 | 通过 | `navigation` 普通锚点保留任务。路径、查询、路由片段、前进后退与刷新使旧文章失效。新文章需重新主动翻译。 |
| B24 | 通过 | `selection-clock`、`selection-outages`、`outages` 核对超时与限流最多两次自动重试。跨入口取最晚期限，硬停止按修订隔离，旧凭据的错误不影响修复后新账户。 |
| B25 | 通过 | `privacy-windows` 普通窗口关闭并清空后查词、直译、整页和重启均无持久译文。无痕另核对普通缓存不变。已保存密钥仅见于受信任配置和对应鉴权，307 不转发。开启时的留存见 C31。 |

## A01–A13 回归

对照[首版规格](specs/v0.1.0.md)。动态页面允许改写后的新版本在稳定后另行加入。迟到结果仍不能错位。

| 编号 | 结果 | 操作与观察 |
| --- | --- | --- |
| A01 | 通过 | `first-run`、`preferences` 初次配置、浏览和重开面板均未触发网页翻译。 |
| A02 | 通过 | `model-catalog`、`custom-model` 配置和默认项重启保留。密钥掩码显示，改服务地址或供应商不带旧密钥。 |
| A03 | 通过 | `cloud-models`、`local-model` 模型列表失败后可手填 ID。固定示例独立试译，列表成功而翻译失败仍有提示。 |
| A04 | 通过 | `custom-model`、`local-model`、`reading` 模拟远程鉴权、回环免密和拒绝远程 HTTP。网页中的指令不能改投其他服务。 |
| A05 | 通过 | `document`、`reading`、`viewport` 按标题、正文、引用、嵌套列表和单元格对齐，包括已加载的屏外段落，原链接可用。 |
| A06 | 通过 | `language`、`follow-reading` 目标语言段落跳过，外语标题与繁转简可译。空正文和全目标语言页均零请求。 |
| A07 | 通过 | `document`、`reading`、`mixed-reading` 排除代码块、表单、隐藏、菜单和编辑内容。行内命令、日期、公式及网页输入值保持。 |
| A08 | 通过 | `reading`、`technical-layout` 先完成的段落可先读。译文位于原文下，字体与颜色随原文，不透明度 0.85。 |
| A09 | 通过 | `retry`、`group-retry`、`reading-versions` 倒序按标识对应，漏项、重复和结构异常均不按下标猜测。受损段可单独重试，脚本不执行，过期原文不落旧结果。 |
| A10 | 通过 | `controls`、`page-selection` 连点与重开面板不会重复启动。手动暂停跨切页保留，改选后确认重译才替换任务。 |
| A11 | 通过 | `outages` 初次加两次自动尝试后可以手动重试。限流等待，鉴权或余额异常停止，已完成译文仍可读。 |
| A12 | 通过 | `controls`、`reading-controls`、`rich-redraw` 取消保留已显示译文，恢复清理可确认的生成物，原链接、输入值及事件保留。 |
| A13 | 通过 | `reading`、`access-removal` 受限页面和拒绝授权均有提示，未向模型发送正文。单独撤销临时访问的缺口见 B10。 |

## 数据和材料检查

对原始归档的 244 个源码及文档文件、修正后的测试与文档、生产目录、ZIP 解压文件、验收记录、构建与测试日志和失败上下文做了特征扫描及命中复核。检查常见密钥前缀、私钥、鉴权字面量和含凭据的 URL。源码中的匹配项属于虚构测试配置及地址校验用例。第 356 项及三次复跑的失败上下文包含测试源码里的虚构密钥示例。产物中未见合成密钥、受保护内容标记或测试服务地址。打包代码里的 `model.test` 是固定试译的消息名。未发现真实凭据或私密正文。检查未覆盖工具依赖、浏览器临时个人资料或任意编码的内容。

- **受控实验**　隔离浏览器使用合成手册、讨论页、技术页和动态回复。本机模拟模型逐次记录实收、断开、峰值和约定用量。仅验证扩展行为、已观察的请求、存储和日志。复杂裁切无法确认完全可见时可能保守漏译。未做浏览器磁盘或系统日志取证。
- **真实网页**　本次未访问真实网站或私密资料。首版网页抽样、既往候选或审查修复结果均未算入本次统计。
- **真实服务**　未使用真实凭据、付费调用或真实供应商接口。长文计时和估算不能证明真实服务的速度、费用或翻译质量。

## 审查修复后复测

### 首轮修复包

2026-12-27，`454b73100163466cc9dc02e2b0070f2587a26371` 包含[审查后的 14 个提交](reviews/v0.4.0.md#修复对照)。受测系统、Node.js、pnpm、TypeScript、WXT、Vitest、Playwright 和配套 Chromium 版本与[首轮记录](#候选包与复测命令)相同。以下数量均独立于首轮候选和修复过程中的定向复测。

- **构建**　从 Git 导出 245 个文件，按原锁文件离线安装，复用 181 个包、零下载。安装前后锁文件的 SHA-256 均为 `18f72b9627349f4ac75dbc0b7392f5116ff28fe323f45d53a302cd5898b56dcf`。类型检查通过，Vitest 24 个文件、164/164 通过，无跳过。生产构建和 ZIP 构建通过。
- **受测包**　`transhin-0.4.0-chrome.zip` 为 202,822 字节，SHA-256 为 `3889238b7677d45878f4ba3d07d297373c583f3ef2f0943b49fd2a217e3f09c2`。压缩校验通过，解压后 19 个文件共 543,035 字节，与两次构建的生产目录逐文件一致。MV3、0.4.0，包含 5 个图标和许可证。固定权限仍为 `storage`、`activeTab`、`scripting`、`contextMenus`，HTTP(S) 主机权限可选。
- **独立性能对照**　[两版各三轮](performance-v0.4.0.md#审查修复后复测) 6/6 通过。冷读 34 段实发从 12 批减至 9 批，原样重读全命中零请求，只改一节时 1 批 3 段。首条出现时间有早有晚。未用模拟结果推算真实模型的速度、价格或翻译质量。
- **回执恢复**　[六种受控时序](reviews/v0.4.0.md#回执恢复的边界)另行模拟会话写入持续失败。后台仍在时可恢复可靠回执。后台先退出时，无痕首笔及尚未暂存的普通窗口迟到更正在此提交上都可能只剩估算。浏览器用例中已成功暂存、仅日或页汇总写入失败的情况与此分开核对。

复现时使用[整版复测](TESTING.md#整版复测)的三份旧包，分别由 `b76a6ba`、`517b651`、`fa63751` 按各自锁文件重建。以下命令从仓库根目录运行，`previous` 指向这三个提交目录的父目录。独立对照使用不同输出目录，实际运行与全套并行。

```sh
set -e
set -o pipefail
export TRANSHIN_UPGRADE_FROM="$previous/b76a6ba/.output/chrome-mv3"
export TRANSHIN_UPGRADE_FROM_V020="$previous/517b651/.output/chrome-mv3"
export TRANSHIN_UPGRADE_FROM_V030="$previous/fa63751/.output/chrome-mv3"
suite=$(mktemp -d)
mkdir "$suite/archive"
git archive 454b731 | tar -x -C "$suite/archive"
cd "$suite/archive"
pnpm install --offline --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
cp -R .output/chrome-mv3 "$suite/production"
pnpm zip
archive=.output/transhin-0.4.0-chrome.zip
unzip -t "$archive"
unzip -q "$archive" -d "$suite/unpacked"
diff -qr "$suite/production" "$suite/unpacked"
diff -qr .output/chrome-mv3 "$suite/unpacked"
node -e "const m=require('./.output/chrome-mv3/manifest.json'); require('node:assert/strict').deepEqual([m.manifest_version,m.version],[3,'0.4.0'])"
shasum -a 256 "$archive" pnpm-lock.yaml
pnpm exec playwright test --workers=2 --reporter=list
```

独立性能对照和 D10 单进程复跑从受测归档执行。两进程配对和第 372 项复跑另用同一提交的独立副本，解压受测 ZIP。各段保留相同的 `suite` 和升级变量。全套一旦失败，上面的 `set -e` 会退出脚本，请保留原始结果。

```sh
pnpm exec playwright test tests/e2e/performance.spec.ts --workers=1 --repeat-each=3 \
  --reporter=list --output="$suite/performance-results"
pnpm exec playwright test tests/e2e/cache-groups.spec.ts:228 --workers=1 --repeat-each=3 \
  --reporter=list --output="$suite/d10-recheck-results"
# 以下从仓库根目录另起
mkdir "$suite/d10-probe"
git archive 454b731 | tar -x -C "$suite/d10-probe"
cd "$suite/d10-probe"
pnpm install --offline --frozen-lockfile
mkdir .output
unzip -q "$suite/archive/.output/transhin-0.4.0-chrome.zip" -d .output/chrome-mv3
diff -qr .output/chrome-mv3 "$suite/unpacked"
pnpm exec playwright test tests/e2e/cache-groups.spec.ts:228 tests/e2e/cache-retention.spec.ts:243 \
  --workers=2 --repeat-each=3 --reporter=list --output="$suite/d10-pair-results"
pnpm exec playwright test tests/e2e/reading-controls.spec.ts:201 --workers=1 --repeat-each=3 \
  --reporter=list --output="$suite/controls-recheck-results"
```

### 首轮修复包的浏览器复测

**首轮修复包的全套未通过。** 2026-12-27 15:43:27–16:12:11（UTC+08:00），耗时 1,723.820 秒。两个工作进程、82 个文件、570 项都有结果，568 通过、2 失败、0 跳过、0 未运行、0 自动重试，退出码 1。三代实际构建升级及首次快捷键均通过，`privacy-windows` 11/11，套件内性能对照 2/2。首轮候选曾涉及的两种评论时机和重绘重读均已通过，以下两项超时发生在其他位置。

**第 62 项** `cache-groups.spec.ts:228`（D10）在[授权准备](../tests/e2e/permission.ts)中止。等待 5 秒后原生授权框的按钮数为 0，预期为 2。尚未进入正文消失后仅允许可见副本确认缓存的断言。同包同用例单进程独立复跑 3/3 通过，23.086 秒。另从同一提交解出独立副本并使用原 ZIP，搭配当时并行的 D13 两进程复跑三轮，6/6 通过，25.444 秒。复跑结果单列，不覆盖首次失败。

另外用临时脚本复用原测试的设置、保存和授权操作，单独观察授权框 10 次，均可加载模型。每次都能观察到受信任点击、焦点及用户激活，点击后 306–370 毫秒首次观察均为 1 个弹框、2 个按钮。没有复现首次失败，无法确定当时未找到按钮的原因。此组探测未计入整版用例。

**第 372 项** `reading-controls.spec.ts:201`（B11、B15、B22）中，旧目标与旧模型收到原段及评论，评论保持在途。点击重译并执行授权操作后，第 236 行等了 5 秒仍未观察到旧评论请求中止。原段的旧译文还在，评论尚无译文。后续重译、快捷键恢复和新收件未验证。同包独立复跑 3/3 通过，30.962 秒。

另做三次授权对照，共 43.630 秒。正常操作时，取得新授权后 12 毫秒观察到旧连接关闭。仅在独立对照省去第二次授权点击前的 750 毫秒等待时，5 秒后弹窗仍在、未获权，旧译文与连接保留。随后正常授权，22 毫秒后连接关闭，两段重译与恢复通过。主动拒绝也会保留旧译文和连接，同时显示拒绝提示。首次现场没有弹窗和实际授权状态的观测，无法确定根因。三次对照均未计入全套。

**材料核对**　复跑后核对两份各 245 个源文件的目录、ZIP 及三代旧版和本次两份构建、解压件合计 111 个文件，哈希均未变。扫描源文件、产物、日志、失败现场和独立探测，现场的 4 处鉴权和 1 处凭据字面量逐行对应测试中的虚构样本。产物中的测试域名均为内部连接名或试译消息。未发现真实凭据或私密正文。

**桌面 Chrome 157**　用同一份 `454b731` ZIP 在 macOS 无头复验。首轮 100/100，零失败、跳过、重跑。原脚本 74 项，比首轮候选多一项同文档已用完 50,000 Token 时屏蔽站点再解除的检查。另加双设置与估算 7 项、修复与阅读 19 项。按执行方式分为原夹具 78 项、管理页装载适配 16 项、临时探测 6 项。实际三代升级、双无痕窗口、双服务互换与同文档额度均复验通过。核对 94 个原夹具目录文件和生产包，扫描 23 个桌面日志、结果及报告，未命中指定敏感特征。原生菜单点选及[五项部分验证](#平台和入口缺口)仍留缺口。

### 补修包

2026-12-27，受测代码为 `de839778f35cfe9799e7d0f575df060cce76d119`。相对 `454b731` 补上[普通窗口迟到的可靠用量恢复](reviews/v0.4.0.md#回执恢复的边界)及统计可能不完整的提示。沿用[首轮环境](#候选包与复测命令)，隔离浏览器资料，只用合成内容、虚构配置和本机 HTTP(S) 模拟服务。

- **来源和构建**　Git 归档 246 个文件共 2,582,425 字节，逐个核对 Git 对象。按锁文件离线安装，复用 181 个包、下载 0，锁文件哈希与首轮相同。三代实际旧版的 54 个文件哈希与前两轮一致。类型检查通过，Vitest 25 个文件 174/174 通过，无跳过。生产构建和 ZIP 构建通过。
- **受测包**　`transhin-0.4.0-chrome.zip` 为 203,202 字节，SHA-256 为 `1dccaaab995c3f9cb486d627b9d34acc4f166c066548d33a4d5dc7e51f51e8f7`。压缩校验通过，解压 19 个文件共 544,664 字节，无重名，与两次生产目录逐文件逐字节一致。清单 MV3、0.4.0，后台、面板、设置和 5 个图标入口均已核对。固定权限仍为 `storage`、`activeTab`、`scripting`、`contextMenus`，HTTP(S) 主机权限可选。
- **独立性能对照**　[三轮 6/6](performance-v0.4.0.md#补修包复测)通过。冷读、原样重读、只改一节的请求数从每次 12 批降至 9、0、1 批。冷读整页中位耗时由 2,982 降至 1,670 毫秒，首条可见由 1,179 增至 1,216 毫秒。

#### 补修包的浏览器复测

**补修包的首次全套未通过。** 2026-12-27 16:12:15–16:40:34（UTC+08:00），耗时 1,699.685 秒。两个工作进程、82 个文件共 571 项，570 通过、1 失败、0 跳过、0 未运行、0 自动重试，退出码 1。按文件和测试标题核对上一轮 570 项均在，新增 D31、D39 的会话暂存失败检查在第 533 项通过。D10 的 `cache-groups.spec.ts:228` 本轮编号 61，通过了授权准备和缓存回执断言。

三代实际构建升级、首次快捷键及双服务均通过。`usage-interruption` 10/10、`usage-recovery` 8/8、`privacy-windows` 11/11、套件内性能对照 2/2。复核 246 个源文件、54 个旧版文件、两次构建及解压的各 19 个文件和 ZIP，共 358 条校验值，均未变化。

**第 372 项再次超时。** `reading-controls.spec.ts:201`（B11、B15、B22）耗时 12.5 秒。模拟服务已按原配置收到原段和新增评论，面板显示 1 / 2。点击重译并执行授权操作后，第 236 行等待 `late?.aborted` 变为 `true`，5 秒后仍为 `false`。原段仍有旧译文，评论未译，未执行重译完成、快捷键恢复和新请求断言。本次更换配置后新增评论的两种时机及重绘重读用例均通过。

同一归档、独立单工作进程与全套并行。原用例和时限保持不变，三轮分别为通过 9.2 秒、失败 12.8 秒、通过 9.3 秒，合计 32.909 秒，2/3 通过，退出码 1。第二轮仍在第 236 行超时。两份错误快照均与[首轮修复包](#首轮修复包的浏览器复测)第 372 项逐字节相同。快照缺少弹窗、实际主机授权和面板状态，单凭原先的授权对照无法确定历史失败原因。

核查源文件、构建及 ZIP、日志和复跑现场，未发现真实凭据或私密正文。本轮两份现场各有 4 处鉴权和 1 处凭据字面量，均与测试源码的虚构样本逐行相同。每份生产输出中的 4 处测试域名均为内部连接名或试译消息。特征筛查不覆盖任意编码和未知格式。

#### 补修包的桌面复验

macOS 27.3.1 arm64，桌面 Google Chrome 157.0.8103.40，无头模式。用同一 ZIP 的副本，逐文件核对 94 个原夹具目录文件。按[桌面复验方法](#桌面复验方法)用单工作进程分组，首轮 **117/117 通过，0 失败、0 跳过、0 中断、0 重跑**。其中原夹具 94 项、管理页装载适配 17 项、独立探测 6 项。按测试标题核对上一轮 100 项均在内，另加中断 7 项、恢复 8 项、跨日和断线估算各 1 项。两份中断及恢复测试的 10 + 8 项全部覆盖。核对前后生产包及解压目录一致，32 个桌面日志、结果和报告等文件未命中指定敏感特征。

- **D31、D35、D38–D41**　首次暂存迟到校正时阻断会话写入，等本地后备写入完成后再关后台。普通日账内未见合成原文、主机、文章用量键、标签页或文档标识。重启后本页和今日均为 50,000 Token、1 次调用、0 预留，继续整页受单页上限拦截。分别阻断日账或文章写入的两项结果相同。页面在途且试译排队时中断，旧排队请求没有重发。按估算结清后看到估算可能偏高、统计可能不完整两项提示。换文章和模型后，旧调用 50、新调用 17、今日共 67 Token，预留为 0。
- **D01、D02、B08、C01**　首装核对默认值、空缓存和零用量，授权后只加载列表。首版实际升级覆盖面板及首次整页、划词快捷键。v0.2.0 保留两账户及目标。v0.3.0 同路径升级并重启后保留 ID、两项模型授权、独立划词、偏好、风格、提示词和术语，未补授权，升级本身零请求。主动整页和划词各调用原服务 1 次。
- **C31、D40、D41**　两个无痕窗口合计 62 Token，普通窗口仍为 31 Token、3 次调用，3 条缓存及使用时间不变。最后一窗关闭后重开未恢复旧无痕用量。普通、无痕及普通窗口交换两服务职责各跑一轮。每轮整页接收方 7 次、独立划词接收方 8 次，合计 2 次列表 GET、13 次翻译 POST。普通窗口重读不增加请求，停用保留 9 条缓存，清空后重载和重启仍为空。
- **设置、派发和阅读**　同一配置降至单路时，未发预留降至 92 Token，3 次试译顺序完成。双设置窗口分别保留不同字段修改，同字段冲突时保留另一份草稿。撤权中止在途与排队试译，重新授权不补发。原文档已用尽单页额度，屏蔽站点再解除后主动划词仍受限。操作编号回显的 4 种选区结果都未缓存。配置变更后排队及后来新增的评论可恢复，相同占位文本的两条命令能分别还原。
- **入口观察**　英文、简中界面各触发可信右击，均零翻译请求。右击前、按下及松开后各观察到 604 个 UI 节点，未看到菜单视图及对应标签。临时访问在调用前、仅右击后、调用工具栏后和跨站后分别为拒绝、拒绝、允许和拒绝。仅验证窗口内合成的快捷键、改键及解绑。未重做有界面探测，未点选原生菜单。

#### 补修包的验证边界

- [B02、B10、B11、C13、C32 的五项缺口](#平台和入口缺口)仍在。未验证原生菜单文案、首次唤起、打开后改选、编辑区、跨隐藏区等路径。站点屏蔽、模型主机撤权、跨站导航不代表在默认界面单独撤销同文档的 `activeTab`。未操作系统文件选择器、实体键盘或系统剪贴板，未在 Windows、Linux 等其他平台实测。
- 隐私检查限于受测存储、公开消息、浏览器事件、日志和实际模拟端收件。未做磁盘取证或系统日志分析，未用真实网页、真实模型或付费服务。按扩展交给 `fetch` 的翻译尝试计量，仍有 [HTTP 408 的浏览器内部重发边界](#计量边界)，无法据此推断真实账单。
- [回执恢复](reviews/v0.4.0.md#回执恢复的边界)需要后台存活或至少有一份保存成功的记录。普通窗口的会话与本地存储同时无法写入，或无痕窗口的会话存储持续不可写，若后台在恢复前退出，内存中的可靠值会丢失。此时按预估结算，统计可能不完整。未在浏览器中强制制造每种故障组合。

#### 补修包的复测命令

从仓库根目录设置与[首轮修复包](#首轮修复包)相同的三个升级变量。旧版目录的重建方法见[整版复测](TESTING.md#整版复测)。以下命令保留独立的性能结果目录。查看计划和实际运行都显式禁用重试。

```sh
set -e
set -o pipefail
d=$(mktemp -d)
mkdir "$d/archive"
git archive de83977 | tar -x -C "$d/archive"
cd "$d/archive"
pnpm install --offline --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
cp -R .output/chrome-mv3 "$d/production"
pnpm zip
archive=.output/transhin-0.4.0-chrome.zip
unzip -t "$archive"
unzip -q "$archive" -d "$d/unpacked"
node -e "const m=require('./.output/chrome-mv3/manifest.json'); require('node:assert/strict').deepEqual([m.manifest_version,m.version],[3,'0.4.0'])"
diff -qr "$d/production" "$d/unpacked"
diff -qr .output/chrome-mv3 "$d/unpacked"
shasum -a 256 "$archive" pnpm-lock.yaml
pnpm exec playwright test tests/e2e/performance.spec.ts --workers=1 --repeat-each=3 \
  --retries=0 --reporter=list --output="$d/performance-results"
pnpm exec playwright test --list --workers=2 --retries=0
pnpm exec playwright test --workers=2 --retries=0 --reporter=list
```

第 372 项独立复跑从同一归档的另一个终端执行，保留 `d` 和三个升级变量，单列结果目录。

```sh
cd "$d/archive"
pnpm exec playwright test tests/e2e/reading-controls.spec.ts:201 --workers=1 --repeat-each=3 \
  --retries=0 --reporter=list --output="$d/controls-recheck-results"
```

桌面 Chrome 使用另一份隔离归档和同一 ZIP 解压件，沿用三个升级变量。以下是补修后可用原夹具直接执行的筛选。需要管理页装载、重载及完整浏览器重启的用例在副本按[桌面补测说明](TESTING.md#桌面-chrome-补测)单独准备，仍用一个工作进程。临时的 6 项观察未收入仓库。

```sh
export TRANSHIN_TEST_CHROME=1
pnpm exec playwright test usage-interruption.spec.ts --grep 'buffered correction survives' \
  --workers=1 --reporter=list
pnpm exec playwright test usage-recovery.spec.ts usage-interruption.spec.ts \
  --grep-invert 'full browser restart|buffered correction survives|a buffered report after navigation' \
  --workers=1 --reporter=list
pnpm exec playwright test usage-estimate.spec.ts usage-midnight.spec.ts \
  --grep 'a past-day response|a disconnect and a timeout' --workers=1 --reporter=list
```

### 授权测试修订

在 `de83977` 上单独复查[第 372 项](#补修包的浏览器复测)。旧用例只在授权按钮出现后等待 750 毫秒并派发点击，未确认弹窗已消失或新主机已获许可。以下都使用隔离资料和模拟服务，诊断脚本未计入整版用例数。

- **原操作与对照**　阅读控制和重绘两份文件 15/15 通过。保留 750 毫秒等待，只读观察面板的 12 次都通过，辅助函数返回至新主机获权相隔 0–11 毫秒，获权至旧连接关闭相隔 9–27 毫秒。另在失败后才采集状态，两进程 18/18、单进程 12/12。仅在对照中把第二次主机许可改成按钮出现就点，2/2 复现 5 秒后尚未中止。此时弹窗仍有两个按钮，面板等待，旧译文保留。另一次加强断言后，获权和中止均为假。
- **按钮可用与实际授权**　一次原生控件观测中，允许按钮的 `EnabledInViewsSubtree` 在 402 毫秒仍为假，503 毫秒时已为真。试验只等所选按钮启用，重译和 D10 各三轮通过，A04 拒绝后三轮都未等到弹窗消失。拒绝按钮即使看似已启用，也可能未接收输入。改为同意和拒绝都等待允许按钮启用。
- **中间提交 `311e86b`**　增加[原生控件状态读取](../tests/e2e/browserUI.ts)、[弹窗关闭检查](../tests/e2e/permission.ts)和[新主机授权断言](../tests/e2e/reading-controls.spec.ts)。类型检查、174 项单测通过。D10、A04、重译共 9/9，桌面 Chrome 2/2，额度、阅读、重绘和六种拒绝路径合计 29/29。但重译同两项重绘配对跑三轮为 8/9，第 4 项在第 224 行首次主机授权后等了 5 秒，弹窗仍在，尚未到第二次授权。单独尝试键盘输入时，原生调试接口不支持该节点。
- **后续提交 `d11c14a`**　恢复原有的 750 毫秒等待，再核对允许按钮已启用。只点击一次，检查弹窗消失。重译前确认新主机尚未获权、旧连接尚未中止，随后在原有的同一段 5 秒轮询中核对新许可与旧连接中止。保留原模型、目标语言、逐段收件、译文和恢复检查。两次提交合计只改了三份测试文件，未改生产代码。

过早点击可以产生历史超时的现象。原始三份现场均缺少授权状态，仍然无法确定当时的具体原因。D10 另有一次未找到授权按钮，发生阶段不同。定向和整版结果分别记录，互不覆盖。

#### 授权修订的定向复测

`d11c14a` 通过类型检查和 25 个文件共 174 项单测。配套 Chromium 双进程的重译及两项重绘四轮 12/12，重译、拒绝和 D10 三轮 9/9。桌面 Google Chrome 157.0.8103.40 无头单进程另测重译和拒绝 2/2。各组有重叠，均未自动重试。复测前按[补修包命令](#补修包的复测命令)改用 `d11c14a` 归档并准备生产构建。旧版升级变量已设置，筛选未涉及升级。

```sh
pnpm typecheck
pnpm test
pnpm exec playwright test tests/e2e/reading-controls.spec.ts:201 tests/e2e/reading-redraw.spec.ts:6 \
  tests/e2e/reading-redraw.spec.ts:73 --workers=2 --repeat-each=4 --reporter=list
pnpm exec playwright test tests/e2e/reading-controls.spec.ts:201 tests/e2e/custom-model.spec.ts:68 \
  tests/e2e/cache-groups.spec.ts:228 --workers=2 --repeat-each=3 --reporter=list
TRANSHIN_TEST_CHROME=1 pnpm exec playwright test tests/e2e/reading-controls.spec.ts:201 \
  tests/e2e/custom-model.spec.ts:68 --workers=1 --reporter=list
```

### 授权修订后整版复测

2026-12-27，受测提交 `d11c14aaeea527c4cbe7bd2e970a6c074b849ed3`。从独立 Git 归档核对 246 个文件、2,583,522 字节。与 `de83977` 相比只变更[三份授权和重译测试文件](#授权测试修订)。同一台 macOS arm64 上按原锁文件离线安装，类型检查、Vitest 25 个文件共 174/174、生产构建和打包均通过。

**同一生产包**　`transhin-0.4.0-chrome.zip` 为 203,202 字节，SHA-256 为 `1dccaaab995c3f9cb486d627b9d34acc4f166c066548d33a4d5dc7e51f51e8f7`。解压 19 个文件共 544,664 字节，与两份生产目录逐文件一致。整包与[补修包](#补修包)逐字节一致。[117 项桌面复验](#补修包的桌面复验)和[独立三轮长文对照](performance-v0.4.0.md#补修包复测)在 `de83977` 执行，未在新归档重复。修订后的[桌面定向 2 项](#授权修订的定向复测)单列。

**复测命令**　按[补修包命令](#补修包的复测命令)另建目录，将归档命令换为 `git archive d11c14a | tar -x -C "$d/archive"`，沿用三代升级变量。完成安装、类型检查、单测、构建和 ZIP 核对后，用 `cmp "$archive" "$prior"` 对照 `prior` 指向的 `de83977` 受测 ZIP，再运行以下两条命令。

```sh
pnpm exec playwright test --list --workers=2 --retries=0
pnpm exec playwright test --workers=2 --retries=0 --reporter=list
```
