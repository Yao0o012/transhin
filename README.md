# Transhin

在桌面版 Chrome 中对照阅读原文与译文。使用自己的模型，按需翻译。

Read original paragraphs alongside translations in desktop Chrome. Bring your own model and translate on demand.

## 本地安装

1. 安装 Node.js 24 和 pnpm 11。在仓库根目录运行以下命令。

   ```sh
   pnpm install --frozen-lockfile
   pnpm build
   ```

2. 在 Chrome 打开 `chrome://extensions/`，开启右上角的「开发者模式」，点击「加载已解压的扩展程序」，选择仓库下的 `.output/chrome-mv3/`。macOS 文件选择器中按 ⌘⇧. 可以显示隐藏目录。
3. 在工具栏的扩展程序菜单中固定 Transhin。点击靛蓝色 **T** 图标，在操作面板中选择配置模型，即可打开独立设置页。打开面板和设置无需密钥，也不会发送翻译请求。

修改代码后，重新运行 `pnpm build` 并在扩展程序页面重新加载 Transhin。

## Local installation

1. Install Node.js 24 and pnpm 11, then run these commands from the repository root.

   ```sh
   pnpm install --frozen-lockfile
   pnpm build
   ```

2. Visit `chrome://extensions/` in Chrome. Enable **Developer mode**, click **Load unpacked**, and choose the project's `.output/chrome-mv3/` directory. Press ⌘⇧. in the macOS file picker to show hidden directories.
3. Pin Transhin in the toolbar's Extensions menu. Click the indigo **T** and choose **Set up a model** to open settings in a separate tab. Opening either view requires no API key and sends no translation requests.

After making changes, run `pnpm build` again and reload Transhin on the Extensions page.

## 验证 · Verification

```sh
pnpm typecheck
pnpm exec playwright install chromium
pnpm test:e2e
```

Playwright 使用隔离的临时 Chromium 配置加载生产构建。首次使用测试验证工具栏、设置页和再次打开面板的行为。

Playwright loads the production build in a temporary Chromium profile. The first-run test covers the toolbar, settings and reopening the panel.

[MIT License](LICENSE)
