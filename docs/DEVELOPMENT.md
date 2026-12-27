# 开发与贡献指南

Transhin 是 [MIT 许可](../LICENSE)的桌面 Chrome 扩展。产品操作见[中英文说明](../README.md)，架构入口见[系统架构](ARCHITECTURE.md)，Agent 从 [AGENTS.md](../AGENTS.md) 开始。

## 从干净目录运行

已有工作区时先查看当前分支和未提交修改。首次克隆可使用下列命令，SSH 访问未配置时也可使用公开仓库的 HTTPS 地址。

```sh
git clone git@github.com:Yao0o012/transhin.git
cd transhin
git status --short --branch
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm build
```

克隆后默认在 `main`，本次本地交付时仍为 v0.3.0 的 `fa63751`。v0.4.0 尚未推送。请在持有 `integration/v0.4.0` 的本地仓库，从[验收记录](acceptance-v0.4.0.md#授权修订后整版复测)选取受测提交，按[整版复测](TESTING.md#整版复测)单独归档构建。

[package.json](../package.json) 要求 Node.js 24.x 与 pnpm 11.25.0。生产构建在 `.output/chrome-mv3/`。在桌面 Chrome 打开 `chrome://extensions/`，启用开发者模式，加载该目录。修改后重新构建，在扩展管理页重新加载并刷新文章页。

- 本地迭代可用 `pnpm dev`。生产验收使用 `pnpm build` 对应的产物。
- 执行 `pnpm zip` 可生成当前版本的本地 ZIP。v0.4.0 的文件为 `.output/transhin-0.4.0-chrome.zip`。检查解压根目录含清单、图标和许可，浏览器加载解压后的目录。按[整版复测](TESTING.md#整版复测)逐文件比较构建与解压目录，保留受测 ZIP 的 SHA-256。
- 浏览器测试还需要 OpenSSL 命令行工具和 Playwright 对应的 Chromium。具体命令见[测试指南](TESTING.md)。常规测试无需真实密钥。
- `.output/`、`.wxt/`、依赖和测试输出由工具生成，不随 Git 克隆。不要把凭据、个人浏览器资料、私密网页正文或未脱敏日志提交到仓库。

## 如何贡献

用 [GitHub Issues](https://github.com/Yao0o012/transhin/issues)记录需求、复现步骤、期待结果和验收条件。引用已有规格与场景，避免重复创建。按一个可独立验证的用户行为组织改动。改模型、权限、调度时也验证拒绝、取消和迟到响应等路径。

默认分支为 `main`。代码命名使用英文，提交遵循 Conventional Commits，例如 `fix: preserve completed translations on cancel (#12)`。切分提交时将相关测试与实现放在一起。按[文档索引](README.md)更新受影响的约定并说明验证结果。推送和正式发布分别处理。

## Contributing

Use [GitHub Issues](https://github.com/Yao0o012/transhin/issues) to describe a reproducible problem or an observable outcome. Use Node.js 24 and pnpm 11.25.0. The [English guide](../README.md#english-guide) covers installation. See [Build and test](../README.md#build-and-test) for commands. Tests use synthetic credentials. Keep changes focused, update the relevant tests and documentation, and use English identifiers and Conventional Commits. Never include real keys or private page text.
