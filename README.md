# Transhin

在桌面版 Chrome 中用自己的模型翻译网页。每段译文紧跟原文，方便核对术语、链接和代码。v0.1.0 供本地加载使用。

[English guide](#english-guide) · [构建与测试 / Build and test](#build-and-test) · [验收记录 / Test results](docs/acceptance-v0.1.0.md) · [MIT](LICENSE)

[文档索引 / Docs](docs/README.md) · [路线图 / Roadmap](ROADMAP.md) · [开发与贡献 / Contributing](docs/DEVELOPMENT.md) · [Agent 接手指南](AGENTS.md)

## 安装

1. 解压 `transhin-0.1.0-chrome.zip`，将文件夹保存在固定位置。使用源码时，先按下文[构建](#build-and-test)，再使用 `.output/chrome-mv3/`。两种方式都选择直接包含 `manifest.json` 的文件夹。在 macOS 文件选择器中按 ⌘⇧. 显示隐藏目录。
2. 在桌面版 Chrome 打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」并选择上述文件夹。
3. 在工具栏的扩展程序菜单中固定 Transhin。点击靛蓝色 **T** 图标，选择「配置模型」。浏览网页或打开面板都不会发起翻译。

## 从配置到恢复原文

1. 在「模型」中填写显示名称。可选 OpenAI、DeepSeek、Gemini、通义千问预设，或选择「自定义」接入兼容 OpenAI Chat Completions 的文本模型。核对服务地址和地域，再输入 API 密钥。只填基础地址，扩展会追加 `/chat/completions`。
2. 使用本机模型时，先启动兼容服务并加载模型。Ollama 示例地址为 `http://localhost:11434/v1`，LM Studio 为 `http://localhost:1234/v1`。仅本机回环地址可使用 HTTP，服务允许免密访问时可留空密钥。
3. 手填模型 ID，或点击「获取模型列表」后选择。列表不可用时仍可手填。点击「保存模型」，首个模型会成为默认项。可新增、编辑或删除配置。删除默认项后，请从剩余模型中重新选择默认项。
4. 按需点击「测试翻译」，确认服务能将固定短句 “Good morning.” 译为简体中文。试译不含网页正文。试译、整页翻译和重试都可能计费，长文会逐段发送多次请求。
5. 回到普通 HTTP(S) 网页，打开面板，核对服务地址、模型和目标语言，点击「翻译此页」。默认自动识别原文并译为简体中文。「偏好设置」可调整界面语言、外观和默认目标语言。面板内的选择仅对当前文档生效，自定义语言需点击「应用」。修改选择后，点击「重新翻译」才会替换已有译文。
6. 关闭面板后翻译继续。切走标签页会暂停新请求，返回后继续。手动「暂停」后需点击「继续」。「取消」保留已显示的译文，「恢复原文」停止任务并移除译文和失败提示。已发出的请求仍可能计费。

**排查问题**　局部失败时点击对应段落的「重试」。如提示密钥或额度有误，请在设置中检查账户、保存修改并重新试译，再恢复原文并重新开始。Chrome 内部页面、商店和 PDF 不支持翻译。整页翻译覆盖开始时主文档中已渲染的内容，包括首屏以下的段落。稍后加载的内容需恢复原文后重新翻译。

## 权限与隐私

- `activeTab` 和 `scripting` 用于在当前页面执行翻译任务。主动开始翻译后才读取待译段落。获取模型列表、试译或翻译时，Chrome 可能要求授权访问模型服务。确认地址可信后再允许。远程服务必须使用 HTTPS。
- `storage` 用于保存模型配置。密钥在当前 Chrome 个人资料中**未加密**，仅限受信任的扩展上下文读取，不跨设备同步。更换服务商或服务地址后需重新输入密钥。删除配置可移除对应凭据。请在 Chrome 的扩展程序详情中管理已授权的网站。
- 翻译请求直接发往所选服务，包含模型 ID、语言、翻译指令、段落标识及待译文字。扩展跳过表单、编辑区和代码块等内容，不附带网页 HTML、Cookie 或浏览记录。正文仍可能包含敏感信息，译文也会显示在网页中。请仅翻译愿意交给该服务处理的内容。Transhin 没有中转服务器或遥测。

## English guide

Transhin adds a translation below each original paragraph in desktop Chrome. Use your own model and keep the page's links and code available for reference. Version 0.1.0 is for local installation.

### Install

1. Extract `transhin-0.1.0-chrome.zip` into a folder you can leave in place. From source, [build first](#build-and-test) and use `.output/chrome-mv3/`. In either case, choose the folder containing `manifest.json`. Press ⌘⇧. in the macOS file picker to show hidden folders.
2. Open `chrome://extensions/` in desktop Chrome. Enable **Developer mode**, click **Load unpacked** and select that folder.
3. Pin Transhin in the toolbar's Extensions menu. Click the indigo **T** and choose **Set up a model**. Browsing or opening the panel sends no translation request.

### Configure, translate and restore

1. Under **Models**, enter a display name. Choose OpenAI, DeepSeek, Gemini or Qwen, or select **Custom** for an OpenAI-compatible Chat Completions text service. Check the region and Base URL before entering your API key. Transhin appends `/chat/completions` to the base.
2. For a local model, start the compatible server and load a model first. Example addresses are `http://localhost:11434/v1` for Ollama and `http://localhost:1234/v1` for LM Studio. Only loopback services can use HTTP. Leave the key blank if your local server permits it.
3. Enter a model ID or click **Load models** to select one. You can type an ID even if the list fails. Click **Save model**. The first saved model becomes the default. Add, edit or delete profiles here. If you delete the default, choose a new one from the remaining profiles.
4. Optionally click **Test translation** to translate “Good morning.” into Simplified Chinese. The sample contains no page content. Tests, page translations and retries may incur charges. Long pages generate multiple requests, one paragraph at a time.
5. Return to a regular HTTP(S) page. Open the panel, check the service, model and target, then click **Translate this page**. Transhin detects the source language and defaults to Simplified Chinese. **Preferences** controls the interface language, appearance and default target. Panel choices apply to the current document only. Click **Apply** for a custom target. After changing a selection, click **Retranslate** to replace the existing translations.
6. Close the panel to keep reading while translation continues. Switching tabs pauses new requests until you return. A manual **Pause** lasts until you click **Resume**. **Cancel** keeps completed translations. **Restore original** stops the task and removes translations and failure notices. Requests already sent may still incur charges.

**Troubleshooting**

Click **Retry** beside a failed paragraph. For key or quota errors, check your account, save any changes and test again in Settings. Restore the original and start a new translation. Chrome internal pages, the Web Store and PDFs are unsupported. Translation covers the main document as rendered at the start, including offscreen paragraphs. To include content loaded later, restore the original and translate again.

### Permissions and privacy

- Transhin uses `activeTab` and `scripting` to manage the task on the current page. It reads paragraphs only after you start translating. When listing models, testing or translating, approve Chrome's access request only if you trust the model host. Remote services require HTTPS.
- `storage` saves model profiles. API keys are **unencrypted** in this Chrome profile. Access is limited to trusted extension contexts and keys are never synced. Re-enter the key after changing providers or addresses. Delete a profile to remove its credentials. Manage site access on the extension's Details page in Chrome.
- Requests go directly to the selected service with the model ID, language, instructions, paragraph IDs and text. Transhin skips forms, editors and code blocks and omits page HTML, cookies and browsing history. Prose can still contain sensitive data and translations appear in the page. Only translate content you are comfortable sharing with that service. Transhin operates no relay or telemetry.

## Build and test

使用 Node.js 24 和 pnpm 11.25.0，在仓库根目录安装并构建。需要压缩包时运行 `pnpm zip`，生成 `.output/transhin-0.1.0-chrome.zip`。更新源码后重新构建，在扩展程序页面重新加载 Transhin 并刷新网页。

Use Node.js 24 and pnpm 11.25.0 at the repository root. Run `pnpm zip` to produce `.output/transhin-0.1.0-chrome.zip` if needed. After changes, rebuild, reload Transhin on the Extensions page and refresh the article.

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
