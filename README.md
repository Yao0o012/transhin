# Transhin

在桌面版 Chrome 里用自己的模型查词、读长文。译文紧随原文，可以保留链接、强调和自定术语。v0.4.0 本地加载版支持合批和并发翻译，重读时可复用本机译文。打开面板就能看本页和今日用量。

[English guide](#english-guide) · [构建与测试 / Build and test](#build-and-test) · [验收记录 / Test results](docs/acceptance-v0.4.0.md) · [MIT](LICENSE)

[文档索引 / Docs](docs/README.md) · [路线图 / Roadmap](ROADMAP.md) · [开发与贡献 / Contributing](docs/DEVELOPMENT.md) · [Agent 接手指南](AGENTS.md)

**本地版本**　v0.4.0 在本地 `integration/v0.4.0` 分支，尚未推送或正式发布。`main` 仍为 v0.3.0。请使用本次交付的 ZIP，或在持有该分支的仓库构建。可查阅[受测包与校验值](docs/acceptance-v0.4.0.md#授权修订后整版复测)、[审查与修复](docs/reviews/v0.4.0.md)和[长文对照](docs/performance-v0.4.0.md#补修包复测)。

## 安装

1. 解压 `transhin-0.4.0-chrome.zip`，将文件夹保存在固定位置。使用源码时，先按下文[构建](#build-and-test)，再使用 `.output/chrome-mv3/`。两种方式都选择直接包含 `manifest.json` 的文件夹。在 macOS 文件选择器中按 ⌘⇧. 显示隐藏目录。
2. 在桌面版 Chrome 打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」并选择上述文件夹。
3. 在工具栏的扩展程序菜单中固定 Transhin。点击靛蓝色 **T** 图标，选择「配置模型」。浏览网页或打开面板都不会发起翻译。

**从 v0.1.0、v0.2.0 或 v0.3.0 升级**　保留原 Chrome 个人资料和扩展加载路径，不要卸载。用新构建替换该目录的扩展文件，在 `chrome://extensions/` 点击 Transhin 的「重新加载」。确认版本为 0.4.0、扩展 ID 未变，重启浏览器并刷新文章。核对已保存的模型和授权、划词模型、目标与界面语言、外观、风格、提示词及术语。首版用户请先打开面板或设置页一次迁移偏好。若快捷键提示需载入偏好或授权，完成后再按一次。

**第一次翻译前**　打开「设置 → 用量与性能」。新装或从旧版升级时，缓存和用量均为空，不补算历史。普通窗口默认会在本机保存译文，可能含敏感文字。若不想留存，请先关闭「本地译文缓存」。[查看默认额度和清理方法](#用量与性能)。

## 配置模型

1. 在「模型」中填写显示名称。可选 OpenAI、DeepSeek、Gemini、通义千问预设，或选择「自定义」接入兼容 OpenAI Chat Completions 的文本模型。核对服务地址和地域，再输入 API 密钥。只填基础地址，扩展会追加 `/chat/completions`。
2. 使用本机模型时，先启动兼容服务并加载模型。Ollama 示例地址为 `http://localhost:11434/v1`，LM Studio 为 `http://localhost:1234/v1`。仅本机回环地址可使用 HTTP，服务允许免密访问时可留空密钥。
3. 手填模型 ID，或点击「获取模型列表」后选择。列表不可用时仍可手填。点击「保存模型」，首个模型会成为默认项。可新增、编辑或删除配置。删除默认项后，请从剩余模型中重新选择默认项。
4. 按需点击「测试翻译」，确认服务能将固定短句 “Good morning.” 译为简体中文。试译不含网页正文。试译、划词、整页翻译和重试都可能计费。
5. 在「偏好设置」选择界面语言、外观和默认目标语言（初始为简体中文）。在普通 HTTP(S) 网页打开面板，可仅为当前文档改选模型和目标语言。输入自定义语言后点击「应用」。

## 选择风格、提示词和术语

1. 在「偏好设置 → 默认翻译风格」选择「通用翻译」「技术文档」「学术论文」或「语言学习」。例如，读操作手册用技术文档强调参数和步骤，读论文用学术论文强调限定语、数字和引文，学语言时可要求尽量贴近原句顺序。
2. 在「用户术语表 → 新增词条」输入 `worker`，目标选简体中文，指定译法填「工作进程」，点击「保存词条」。再为 `Transhin` 勾选「始终保留原文」，这条对所有目标语言有效。可按原词或指定译法搜索、编辑或删除。遇到冲突，请核对已有词条。
3. 在手册页核对面板的模型、目标、风格、提示词与适用词条数，点击「翻译此页」。例如，连续两段 “The worker opens a port.” 和 “It stays open until shutdown.” 可以一同送译。确认第一段用了「工作进程」，再看第二段的指代是否符合原文。点击「恢复原文」结束阅读，保存的设置仍在。

**哪些要求优先**　安全、输出格式和行内命令保护优先，其次依次是用户术语表、自定义提示词、内置风格和默认翻译要求。词条区分大小写，从左到右匹配，同一起点取最长词组。`port number` 优先于 `port`，`portal` 不会命中 `port`。整页和选区直译在本机匹配并填回译法，发给模型的是占位符。仅含术语、命令和标点的段落可在本机处理，整页中只需保留原文时不重复插入。

**自定义提示词**　在「设置 → 自定义提示词」保存多份有名称的翻译要求，选一份「设为默认」。在面板核对提示词和模型。下次主动翻译整页时，启用的正文会发给该模型。请勿填写密码或密钥。选择「取消默认」或确认删除默认项后，默认提示词回到未启用。保存、切换、获取模型列表和固定短句试译都不会发送提示词。

同时打开多个设置页时，已保存的提示词和词条会同步显示，各页保留自己的草稿。另一页已修改或删除同一条记录时，旧草稿无法覆盖它。可以取消编辑，或选「用草稿新建提示词」或「用草稿新建词条」，核对后再保存。本地保存失败时请保留当前编辑页，检查存储空间或缩短内容后重试。

在面板中，翻译风格和自定义提示词可分别「跟随全局」或临时改选。选「不使用」可仅在此文档停用提示词。恢复原文或在同一文档内切换文章会保留选择，刷新后回到全局默认。若指定的提示词已删除，请先重选、停用或恢复跟随。已有整页任务时，新增正文和单段重试继续沿用「当前任务」的选择。核对「待用选择」后点击「重新翻译」才会替换任务，此时按整页快捷键只会恢复原文。

更改正在使用的提示词正文、删除该提示词或增删改适用词条后，依赖旧规则的翻译和重试会停止。已显示的整页译文会保留，已发请求仍可能计费。请核对选择后「重新翻译」或「恢复原文」。划词失效后请重新选择文字。仅改名或编辑其他语言的专用词条不会中断当前任务。

## 查词和翻译选区

- 在面板核对「划词翻译」的服务和目标语言。默认与整页共用当前选择。要单独指定模型，在「高级设置 → 划词模型」选择已保存的配置，或选「与整页共用」切回。两者沿用同一目标语言。指定配置被删除后需重选。
- 选中文字，右键选「翻译选中文本」或按选区快捷键。两个入口都可在新文档直接使用。调用扩展或打开面板后，下一次选中正文也可点选区旁的小按钮。**只选择或复制文字不会发起翻译。**
- 查单词时，扩展会随选词发送**所在句及词在句中的位置**，优先展示语境义。无法安全分句时只发该词，显示一般释义。短语和连续句段只发送选中文字，行内命令在本地还原。跨越隐藏或编辑区域的选区会被拒绝。
- 查到当前目标语言下完整匹配的词时，浮窗在「我的术语」下单列指定译法或要求保留的原词。模型仍会给出释义，查词请求不附带术语表、自定义提示词或风格。点击「复制」可同时复制两部分。
- 翻译短语和句段时，先在面板核对风格、提示词和本地适用词条数。「与整页共用」会发送启用的提示词正文。单独指定划词模型时，即使选了同一份模型配置，也不发送整页提示词。两种方式都在本地还原术语和命令。整段只含这些内容和标点时，无需请求模型即可复制。
- 在普通窗口开启缓存时，可复用同源网页上相同规则下的完整选区译文。划词直译、查单词与整页翻译分别匹配。手动「重试」会跳过缓存读取。
- 可复制浮窗结果，剪贴板被拒时可手动选择复制。按 Esc、点关闭按钮或点击外部收起。整页暂停或取消后仍可查词。

| 操作 | macOS 建议键 | Windows 建议键 |
| --- | --- | --- |
| 翻译选区 | ⌘⇧U | Ctrl+Shift+U |
| 翻译此页或恢复原文 | ⌘⇧Y | Ctrl+Shift+Y |

在「偏好设置」查看实际快捷键。冲突或未分配时，可到 `chrome://extensions/shortcuts` 改键。若右键菜单里没有翻译项，先打开面板，再重新选字并点选区按钮。参阅[各平台实测范围](docs/acceptance-v0.4.0.md#平台和入口缺口)。

## 连续阅读与停止

1. 核对面板里的服务和目标语言，点击「翻译此页」，或直接按整页快捷键。扩展自动判断各段语言，先译当前屏，再沿滚动方向预取两屏，最后覆盖其他已加载的主文档正文。
2. **「等待新正文」仍可能产生费用。** 任务持续跟进新增或改写的正文。每段稳定满 1 秒才有机会发送。逐字生成的回复停顿够久，中间版本和后来的版本都可能计费。旧版本失效后计为跳过，新版本另计，总数会增长。
3. 关闭面板继续翻译。切走标签页会暂停新的整页请求，切回只解除这项暂停。手动「暂停」后需点「继续」。改选后任务仍沿用原参数，点击「重新翻译」才会替换任务。
4. 「取消」停止跟进并保留已显示的译文。「恢复原文」还会移除译文、提示和划词浮窗。已有任务时，整页快捷键一律恢复原文，包括暂停、等待和取消后。已发请求仍可能计费。换文章后请重新启动。

**上下文和版式**　同一优先范围内连续、稳定的自然段可一起发送，每个上下文组最多 3 段。多个组可合成一次请求，默认最多 10 段、合计 2,000 个 Unicode 码点。可在「用量与性能」调低上限或恢复默认，下一批生效。模型被要求只参考同组语境，服务可以读取同批全部内容。超长单段完整单发。标题、不同评论、列表项、单元格或未稳定的中间段会隔开上下文。进度按段落位置和版本计，单段重试只发失败段。遇到超时、临时网络故障或限流，每段最多自动重试两次。

**并发上限**　同一模型配置在所有窗口共用翻译名额，默认云端 3 路、本机回环服务 1 路。在「用量与性能」中可分别设为 1–8 路或恢复默认。调低上限后，已发请求自然结束，超出新上限的未发请求退回预留并重新排队。多篇文章轮流获取名额。划词、单段重试和试译优先于下一轮整页预取，两类请求都在等待时交替发送。一篇文章也能同时翻译多批。先返回的批次核对后立即显示，重开面板可查看各段进度。划词浮窗和试译按钮会显示等待状态。获取模型列表不占名额。同一账户保存为多份配置时，并发请求可能叠加。

## 用量与性能

在面板比较「本页」和「今日」。在「设置 → 用量与性能」查看今日汇总、重置时间和缓存占用，分别调整以下设置。数值请填正整数。若另一窗口已改过同一项，先记下草稿，再点「重新读取已保存的值」。

| 设置 | 默认值 | 生效范围 |
| --- | --- | --- |
| 本地译文缓存 | 开启，7 天，100 MB | 仅普通窗口。关闭立即停止复用和保存，保留未过期记录。点「清空缓存」并确认才删除全部记录。清空不改开关、已显示译文或用量。 |
| 整页翻译批量 | 10 段、2,000 个 Unicode 码点 | 任一上限都可调低，下一批生效。超长单段完整单发。 |
| 并发 | 云端 3 路、本机 1 路 | 各可设 1–8 路。同一模型配置的各个窗口、标签页与翻译入口共用。 |
| 单页、每日额度 | 50,000、200,000 Token | 均含输入和输出，可独立调节或关闭。关闭保留原值并继续计量。重开按已有用量核算。 |

**重读一篇文章**　假设两节各三段，每节单独组成一个上下文组。恢复原文后再翻译，相同来源、模型、目标和规则下，六处都命中时不会发请求。若只改了第二节的一句，整组语境都变了，可能重发该节三段。若要重新请求模型，先关闭缓存，再恢复原文并启动新任务。

**怎样读统计**　扩展每发出一次翻译请求就计一次，包括已发后失败、取消或重试的请求。浏览器内部自行重发时，扩展可能只看到一次。查词和选区直译与整页共用本页计数，即使单独指定了划词模型。浮窗显示成功计一次划词。固定试译只计入今日，获取模型列表不计翻译用量。整页按任务中首次收到译文的位置和版本计段。同任务副本共用请求，纯本地术语还原不发请求，两者都不增加缓存命中或查询数。

**预留与结算**　发送前预留预计输入和等量输出。用量返回后，面板以服务报告值替换预留。只有总数时列为「未拆分」。有总数和一项明细时，用差值补齐另一项。无法确定的部分按完整消息或模型输出的 UTF-8 字节数除以 3 向上取整，并标明估算。缺少输出文本及用量时沿用发送前的预估，可能偏高。实际用量也可能超出预留和上限，费用以服务账单为准。

**什么时候重置**　切页、换模型、重译或恢复原文保留本页用量。在原文档内屏蔽站点再解除屏蔽，仍沿用本篇的单页用量。刷新或换文章另计一页。普通窗口共享今日用量，重启后仍保留。本机时间零点开始新一天，跨日请求按实际发送日结算，仍在读的文章继续累计本页用量。

**等待或暂停时**　其他请求暂时占用额度时，面板显示「等待用量结算」，结算后活动页上的运行中任务会自动复核。若剩余额度连下一组也容纳不下，面板会说明受限范围和预计用量。已显示的译文和进度保留，合格的缓存和本地结果仍可显示。额度暂停后，即使已调高上限或到了新一天，也要点「继续」才会重新核对剩余正文。如提示用量存储异常，统计可能不完整，稍后点「继续」重查。

**用量恢复**　普通窗口先按估算结算后，若服务补报实际用量，扩展会更正统计。会话存储写入失败时，会在本机临时备份更正所需的数字、日期和随机标识。若两处都写不进去，且后台在保存前退出，统计可能只保留原估算，也可能少计。参阅[用量数据说明](docs/PRIVACY.md#翻译用量)。

**无痕窗口**　允许 Transhin 在无痕模式运行后，各个无痕窗口共享一份临时的当日用量。在无痕窗口打开面板可查看这份汇总。普通窗口单独计数，两边使用相同的上限设置，合计可能超过一份每日上限。关闭最后一个无痕窗口会清除临时用量和预留。若会话存储持续写入失败且后台退出，无痕请求的实际用量可能丢失，只能按已有预留估算。已发请求仍可能计费。

**划词和试译**　同篇文章的划词、整页翻译、重译和新增正文共用两项额度。试译只受每日额度限制。若剩余额度不足，浮窗或试译结果会提示受限范围。检查「用量与性能」后，请主动点「重试」或「测试翻译」。调整额度或恢复授权不会自动补发，也不会解除模型服务的限流或账户限制。

## 译文与常见问题

整页译文尽量保留强调、斜体、删除线、行内命令和链接。译文链接使用可核实的原文目标，点击时才访问。网站反复更改链接目标时，译文链接会退为文字，请使用原链接。格式不可靠时显示完整纯文本。不能确认段落归属或还原命令与术语时，保留原文并提示重试。**完成只表示通过了结构检查。** 请对照原文核实重要的否定、数值和指代。

**排查问题**　若一行文字只露出一部分，或缩放和裁切使可见范围难以判断，扩展可能跳过整段受影响的文字，选区也可能无法翻译。局部失败可点击「重试」。模型服务的密钥或账户余额异常时检查账户、保存修改并重新试译，再恢复原文并重新开始。Chrome 内部页面、商店、PDF 和嵌入框架内的正文不支持翻译。

## 权限与隐私

- 调用工具栏、右键菜单或快捷键时，`activeTab` 和 `scripting` 提供当前网页临时访问，`contextMenus` 提供右键入口。无需全站授权。若 Chrome 屏蔽当前网站，扩展在检查到失去访问权后会停止整页和划词操作。解除屏蔽后需要再次主动调用。模型服务需要另行授权，核对主机后再允许。划词缺少权限时，到设置中对该模型点击「获取模型列表」，再重新划词。
- `storage` 在当前 Chrome 个人资料中保存偏好和配置。密钥**未加密**，限受信任的扩展上下文读取，不跨设备同步。更换供应商或服务地址需重填密钥。删除配置可移除对应凭据。请在 Chrome 的扩展程序详情中管理已授权的网站。
- **本地译文缓存** 仅在相同网页来源（协议、主机、端口）及匹配的规则和语境下复用。命中位置不再外发，命令、术语和链接用本次原文与词表还原。缓存未加密，译文可能含敏感原文。自写入起 7 天失效，命中不延期。容量不足先淘汰最久未用项，浏览器也可能提前回收。恢复原文不会清空。无痕窗口跳过缓存。
- 扩展直连所选服务，远程必须使用 HTTPS。会发送模型 ID、语言、指令、标识和上述待译文字，以及必要的行内格式种类与范围。不附带链接目标属性、网页 HTML、Cookie 或浏览记录。扩展跳过表单、编辑区和代码块等内容。正文仍可能敏感，网页脚本也可能读到译文和浮窗中的本地译法。请仅翻译愿意交给该服务的内容。Transhin 没有中转服务器或遥测。[权限与数据详情](docs/PRIVACY.md)

## English guide

Use your own model in desktop Chrome to look up words in context and read translations below the original paragraphs, with links, emphasis and your preferred terms. Version 0.4.0 batches requests, translates in parallel and can reuse local translations. Open the panel to check usage for this page and today. See the [test results and limitations](docs/acceptance-v0.4.0.md).

**Local build**　Version 0.4.0 is on the local `integration/v0.4.0` branch. It has yet to be pushed or released. The `main` branch still contains v0.3.0. Use the supplied ZIP or build from a checkout of the local branch. See the [tested ZIP and checksum](docs/acceptance-v0.4.0.md#授权修订后整版复测), [review and fixes](docs/reviews/v0.4.0.md) and [long-article comparison](docs/performance-v0.4.0.md#补修包复测).

### Install

1. Extract `transhin-0.4.0-chrome.zip` into a folder you can leave in place. From source, [build first](#build-and-test) and use `.output/chrome-mv3/`. In either case, choose the folder containing `manifest.json`. Press ⌘⇧. in the macOS file picker to show hidden folders.
2. Open `chrome://extensions/` in desktop Chrome. Enable **Developer mode**, click **Load unpacked** and select that folder.
3. Pin Transhin in the toolbar's Extensions menu. Click the indigo **T** and choose **Set up a model**. Browsing or opening the panel sends no translation request.

**Upgrade from v0.1.0, v0.2.0 or v0.3.0**　Keep the same Chrome profile and unpacked folder path. Leave the extension installed. Replace its files with the new build and click **Reload** on the Transhin card at `chrome://extensions/`. Check for version 0.4.0 and the same extension ID. Restart Chrome, refresh the article and check your saved models, host permissions, selection model, target, interface language, appearance, style, prompts and glossary. From v0.1.0, open the panel or Settings once to migrate preferences. If a shortcut asks you to load preferences or grant access, complete that step and press the shortcut again.

**Before translating**　Open **Settings → Usage and performance**. A new installation or an upgrade starts with an empty cache and zero usage. Regular windows save translations locally by default. They may include sensitive text. To prevent this, turn off **Local translation cache** before translating. [Check the limits and learn how to clear the cache](#usage-and-performance).

### Configure a model

1. Under **Models**, enter a display name. Choose OpenAI, DeepSeek, Gemini or Qwen, or select **Custom** for an OpenAI-compatible Chat Completions text service. Check the region and Base URL before entering your API key. Transhin appends `/chat/completions` to the base.
2. For a local model, start the compatible server and load a model first. Example addresses are `http://localhost:11434/v1` for Ollama and `http://localhost:1234/v1` for LM Studio. Only loopback services can use HTTP. Leave the key blank if your local server permits it.
3. Enter a model ID or click **Load models** to select one. You can type an ID even if the list fails. Click **Save model**. The first saved model becomes the default. Add, edit or delete profiles here. If you delete the default, choose a new one from the remaining profiles.
4. Optionally click **Test translation** to translate “Good morning.” into Simplified Chinese. The sample contains no page content. Tests, lookups, page translations and retries may incur charges.
5. Set the interface language, appearance and default target in **Preferences**. The initial target is Simplified Chinese. On a regular HTTP(S) page, panel choices override the model and target for that document only. Click **Apply** after entering a custom language.

### Choose a style, prompt and terminology

1. Under **Preferences → Default translation style**, choose **General translation**, **Technical documentation** for parameters and steps, **Academic papers** for qualifications, figures and citations, or **Language learning** for a closer match to the original word order.
2. In **Glossary → Add term**, enter `worker` as the source term, select Simplified Chinese, enter 工作进程 as the preferred translation and click **Save term**. Add `Transhin` with **Always keep original** for all target languages. Search by term or translation to edit, resolve conflicts or delete an entry.
3. Open a manual and check the model, target, style, prompt and applicable term count in the panel. Click **Translate this page**. For example, “The worker opens a port.” and “It stays open until shutdown.” in adjacent paragraphs can travel together. Check that the first uses 工作进程 and that the pronoun in the second makes sense in context. **Restore original** ends the task and keeps your settings.

**Priority**　Safety, output format and inline code protection come first, followed by your glossary, custom prompt, built-in style and default instructions. Matching is case-sensitive and proceeds from left to right. At the same starting point, `port number` wins over `port`. The term `port` skips `portal`. Page and passage translation use placeholders for matched terms and restore them locally. Paragraphs containing only protected terms, commands and punctuation need no model request. Unchanged originals appear only once on the page.

**Custom prompts**　Save named writing preferences in **Settings → Custom prompts**. Choose **Set as default** on one entry, then check the prompt and model in the panel. Starting a new page translation sends the enabled prompt text to that model. Never include passwords or API keys. **Clear default** or confirm deletion to turn the default off. Editing prompts, changing defaults, loading models and testing the fixed sample send no prompt text.

Open settings pages share saved prompts and glossary entries. Each page keeps its own draft. If another page edits or deletes the same record, you can cancel or choose **Use draft for a new prompt** or **Use draft for a new term**, then review and save separately. If a local save fails, keep the editor open while you check storage space or shorten the draft and try again.

In the panel, choose **Follow default** or override the style and prompt independently. Choose **Off** to disable prompts for this document. Restoring the original or switching articles within the document keeps these choices. Reloading resets them. If your chosen prompt was deleted, choose another, turn it off or follow the default. New text and retries use the **Current task** settings. Check **Next translation** and click **Retranslate** to switch. While a task exists, the page shortcut only restores the original.

When you change the text of an active prompt, delete that prompt or change applicable glossary entries, Transhin stops any translations and retries that use those rules. Completed page translations stay visible. Requests already sent may still incur charges. Review your choices and click **Retranslate** or **Restore original**. For an interrupted lookup, select the text again. Renaming a prompt or changing terms specific to other languages keeps the task running.

### Look up a word or translate a selection

- Check the recipient and target under **Selection translation** in the panel. To use a separate model, go to **Advanced → Selection model** and choose a saved profile. Select **Share with page translation** to return to the default. Both use the same target language. If you delete a designated profile, choose another one.
- Select text and right-click **Translate selected text** or use the selection shortcut. Both work on a new document without opening the panel first. After invoking Transhin or opening the panel, you can also use the small button beside a new selection. **Selecting or copying text alone sends no request.**
- For a single word, Transhin includes **its sentence and position** and shows the contextual meaning first. If it can't safely isolate the sentence, it sends the word alone for a general definition. Phrases and passages include only selected text. Inline commands are restored locally. Selections crossing hidden or editable areas are rejected.
- When the whole word matches a glossary entry for the current target, **My term** shows your preferred translation or the original spelling you chose to keep. The model still provides a definition. Word lookups send no glossary, custom prompt or style instructions. **Copy** includes both sections.
- For phrases and passages, check the style, prompt and number of applicable glossary entries in the panel. **Share with page translation** sends the enabled prompt text. Choosing a selection model explicitly keeps that prompt private, even if you pick the same profile. Both modes restore terms and commands locally. If they cover the entire passage apart from punctuation, you can copy the result without a model request.
- With caching on in a regular window, Transhin can reuse an entire selection on the same origin under the same rules. Direct translations, word meanings and page translations have separate entries. **Retry** skips the cache lookup.
- Copy the result or select it manually if clipboard access fails. Press Esc, click Close or click outside to dismiss. Lookups still work after you pause or cancel page translation.

| Action | Suggested on macOS | Suggested on Windows |
| --- | --- | --- |
| Translate selected text | ⌘⇧U | Ctrl+Shift+U |
| Translate this page or restore original | ⌘⇧Y | Ctrl+Shift+Y |

Check your actual shortcuts in **Preferences**. For conflicts or unassigned keys, use `chrome://extensions/shortcuts` to change them. If the context menu lacks the translation command, open the panel, select the text again and click the selection button. See [platform coverage](docs/acceptance-v0.4.0.md#平台和入口缺口).

### Read a page and stop translation

1. Check the service and target in the panel and click **Translate this page**, or use the page shortcut directly. Transhin detects each paragraph's language, translates visible text first, looks two screens ahead in the scroll direction and then covers the rest of the loaded main document.
2. **Waiting for new text can still incur charges.** The task keeps following new and edited paragraphs. Each must stay stable for one second before dispatch. A pause in streaming text may let an intermediate version go through, so both versions could cost money. Superseded text counts as skipped. New versions add to the total.
3. Closing the panel keeps translation running. Switching tabs pauses new page requests. Returning only lifts the tab pause. A manual **Pause** lasts until you click **Resume**. After changing the model or target, click **Retranslate** to replace the running task.
4. **Cancel** stops following the page and keeps completed translations. **Restore original** also clears translations, notices and the lookup dialog. When a task exists, the page shortcut always restores the original, even after pausing or cancelling and while waiting. Requests already sent may still incur charges. Start again after switching articles.

**Context and formatting**　Adjacent stable paragraphs in the same priority range form context groups of up to three. One request may carry several groups, up to 10 paragraphs and 2,000 Unicode code points in total by default. Lower or reset these limits under **Usage and performance** for the next batch. The model is asked to use only the context within each group. The service can read the entire batch. A longer paragraph travels alone in full. Headings, separate comments, list items, cells and unsettled paragraphs separate groups. Progress counts individual positions and versions. **Retry** sends only the failed paragraph. Timeouts, transient network errors and rate limits allow up to two automatic retries per paragraph.

**Concurrent translations**　Each model profile allows three cloud requests or one local loopback request at a time by default. All windows share the limit. Set each limit to 1–8 or restore defaults under **Usage and performance**. After you lower the limit, requests already sent finish normally. Excess requests waiting to be sent release their reservations and rejoin the queue. Pages take turns. Selections, manual retries and sample translations get the first available slot ahead of page requests, then alternate with them while both are waiting. A single page can use several slots. Each batch appears as soon as its results are verified. Reopen the popup to check paragraph progress. The selection dialog and sample button show when a request is waiting. Loading a model list uses no translation slot. Separate profiles for one account can increase the combined number of requests.

### Usage and performance

Compare **This page** and **Today** in the panel. Open **Settings → Usage and performance** to see today's totals, reset time and cache size. Use positive whole numbers for limits. If another window changed the same field, keep a copy of your draft before choosing **Reload saved values**.

| Setting | Default | What changes |
| --- | --- | --- |
| Local translation cache | On, 7 days, 100 MB | Regular windows only. Turning it off stops reads and writes and keeps unexpired entries. Choose **Clear cache** and confirm to delete all entries. This preserves the switch setting, visible translations and usage. |
| Page translation batches | 10 paragraphs, 2,000 Unicode code points | You can lower either limit for the next batch. A longer paragraph travels alone in full. |
| Concurrent requests | 3 cloud, 1 local | Set each to 1–8. All windows, tabs and translation actions share the limit for a given model profile. |
| Page and daily limits | 50,000 and 200,000 tokens | Both include input and output. Adjust or turn off either limit. Turning it off keeps its value and continues counting. Turning it back on includes previous usage. |

**Rereading an article**　Suppose two sections each form a separate group of three paragraphs. Restore the original and translate again with the same origin, model, target and rules. If all six paragraphs match the cache, the service receives no request. Editing one sentence in the second section can change the context for all three paragraphs there. Only that group may need another request. To request fresh translations, turn off the cache, restore the original and start again.

**Reading the counts**　Each translation request Transhin sends counts, including failures, cancellations after dispatch and retries. Transhin may count only one request if Chrome retries it internally. Selections share the page total even with a separate model. A selection counts once when its result appears. Test translations only count toward today's usage. Loading models uses no translation tokens. Paragraphs count once per position and version in each task when translated text first appears. Duplicate passages can share a request and some glossary matches need no request. These local results add no cache hits or queries.

**Reservations and estimates**　Before sending a request, Transhin reserves the estimated input and an equal amount for output. The service's counts replace the reservation when available. A total without a breakdown appears as **Unsplit**. If the service reports a total and one component, subtraction gives the other. Remaining gaps are labeled as estimates, calculated by dividing the UTF-8 byte length of the full messages or model output by three and rounding up. Without output text or an output count, the original estimate may be high. Actual usage can exceed the reservation and the limit. Check your provider's bill for charges.

**When counts reset**　Switching tabs or models, retranslating or restoring the original preserves the page’s usage. Blocking and unblocking the site in the same document also preserves that usage. Refreshing the page or switching articles resets the page total. Regular windows share a daily total that survives browser restarts. The day changes at local midnight. Requests count on the day they were sent, even if the reply arrives later. The current article keeps its page total.

**Waiting and resuming**　When other requests temporarily reserve tokens a page needs, the panel shows **Waiting for token settlement**. Running tasks in active tabs check again automatically after settlement. If the remaining allowance cannot cover the next group, the panel shows the affected limits and estimated need. Progress and translations stay visible. Eligible cached and local results can still appear. After a limit pauses translation, click **Resume** to check the remaining text, even after raising the limit or starting a new day. If usage storage is unavailable, statistics may be incomplete. Click **Resume** later to check again.

**Recovering usage**　In regular windows, Transhin corrects estimates if the service reports usage later. If session storage fails, Transhin temporarily backs up the counts, date and a random identifier in local storage. If both writes fail and the background worker exits before saving the correction, the estimate may remain and understate actual usage. See [usage data](docs/PRIVACY.md#翻译用量).

**Incognito windows**　If you allow Transhin in Incognito, all Incognito windows share a temporary daily total. Open the panel in an Incognito window to see it. Regular windows count separately. Both use the same limit settings, so combined usage can exceed one daily limit. Closing the last Incognito window clears its usage and reservations. If session storage keeps failing and the background worker exits, Transhin may lose the reported usage for an Incognito request and have to estimate it from the reservation. Your provider may still charge for requests already sent.

**Selections and samples**　Selections, page translations, retranslations and new text in the same article share both limits. Samples only use the daily allowance. If a request would exceed a limit, the selection dialog or sample result tells you which one. Check **Usage and performance**, then click **Retry** or **Test translation**. Changing limits or restoring permissions won't resend a blocked request or lift provider restrictions.

### Translation display and troubleshooting

Page translations can include emphasis, italics, strikethrough, inline commands and links. A translated link uses a verified original destination and opens only when activated. If a site repeatedly changes that destination, the translated link becomes plain text. Use the original link instead. If formatting is unreliable, the complete translation appears as plain text. If Transhin cannot verify the paragraph or its protected terms and commands, it leaves the original and offers a retry. **Completion indicates that structural checks passed.** Compare negations, numbers and references with the original.

**Troubleshooting**　When a line is partly clipped or scaling makes its visible area uncertain, Transhin may skip the affected text, including the visible portion. A selection crossing that area may also be unavailable. Use **Retry** for a failed translation. For API key or provider account errors, check your account, save any changes and test the model again. Restore the original and start a new translation. Chrome internal pages, the Web Store, PDFs and content inside frames are unsupported.

### Permissions and privacy

- Invoking the toolbar, context menu or a shortcut gives Transhin temporary page access through `activeTab` and `scripting`. The `contextMenus` permission enables the right-click entry. No all-sites grant is required. If Chrome blocks the site, Transhin stops page translation and lookups when it detects the loss of access. After unblocking the site, invoke Transhin again. Model hosts require separate access. Check the host before allowing access. If a lookup lacks permission, click **Load models** for that model in Settings, then select the text again.
- `storage` saves preferences and profiles in this Chrome profile. API keys are **unencrypted**, restricted to trusted extension contexts and never synced. Re-enter the key after changing providers or addresses. Delete a profile to remove its credentials. Manage granted sites on the extension's Details page in Chrome.
- **Local translation cache** entries can be reused on the same origin (scheme, host and port) under matching rules and context. Transhin skips sending cached passages and restores commands, terms and links from the current page and glossary. Entries are unencrypted and can contain sensitive text. They expire seven days after saving, even if reused. The least recently used entries are removed first when space runs low. The browser may remove entries earlier. Restoring the original keeps the cache. Incognito windows skip it.
- Requests go directly to the chosen service over HTTPS for remote hosts. They include the model ID, language, instructions, identifiers and text described above, plus any required inline formatting types and ranges. Transhin skips forms, editors and code blocks and omits link destinations from attributes, page HTML, cookies and browsing history. Prose can still contain sensitive data and page scripts may read translations and locally restored terms in the page and selection popup. Only translate content you are comfortable sharing with that service. Transhin has no relay or telemetry.

## Build and test

使用 Node.js 24 和 pnpm 11.25.0，在仓库根目录安装并构建。需要压缩包时运行 `pnpm zip`，生成 `.output/transhin-0.4.0-chrome.zip`。更新源码后重新构建，在扩展程序页面重新加载 Transhin 并刷新网页。

Use Node.js 24 and pnpm 11.25.0 at the repository root. Run `pnpm zip` to produce `.output/transhin-0.4.0-chrome.zip` if needed. After changes, rebuild, reload Transhin on the Extensions page and refresh the article.

```sh
pnpm install --frozen-lockfile
pnpm build
```

浏览器测试需要命令行工具 `openssl` 和 Playwright 配套的 Chromium。首次测试前安装浏览器。测试使用临时配置、合成网页与虚构密钥，通过本地 HTTP(S) 模拟服务响应，无需真实模型账户。

Browser tests require the `openssl` executable and Playwright's Chromium. Install the browser before the first run. Tests use temporary profiles, synthetic pages, fictitious credentials and a local HTTP(S) model fixture. No provider account is needed.

```sh
pnpm typecheck
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
```

完整验收请按[整版复测](docs/TESTING.md#整版复测)准备三个旧版构建与升级变量。

For a full regression run, [prepare all three previous builds and set the upgrade variables](docs/TESTING.md#整版复测).
