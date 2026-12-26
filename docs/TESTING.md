# 测试与验收指南

[首版规格](specs/v0.1.0.md)定义 A01–A13 应观察到的行为。[验收记录](acceptance-v0.1.0.md)记录当时实际执行的环境与结果。本页说明如何复测。首版测试数量只描述当时的运行。

## 常用命令

在按[开发指南](DEVELOPMENT.md)安装依赖后，从仓库根目录运行。

```sh
pnpm typecheck
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
```

`typecheck` 先生成 WXT 类型。`test:e2e` 会先构建 Chrome 生产包。定向复现时先运行 `pnpm build`，再运行 `pnpm exec playwright test --grep A09` 等命令。筛选只匹配测试标题，完整验收仍运行全套。若检查刚打好的 ZIP，先比较解压目录与 `.output/chrome-mv3/`，再直接运行 `pnpm exec playwright test`，避免中间重建。

## 按行为定位用例

| 场景 | 重点检查 | 主要浏览器测试 |
| --- | --- | --- |
| A01 | 首次设置、偏好、打开面板零模型请求 | [first-run](../tests/e2e/first-run.spec.ts)、[preferences](../tests/e2e/preferences.spec.ts) |
| A02–A04 | 持久化、密钥隔离、列表失败后手填、试译、连接地址与权限 | [model-catalog](../tests/e2e/model-catalog.spec.ts)、[custom-model](../tests/e2e/custom-model.spec.ts)、[cloud-models](../tests/e2e/cloud-models.spec.ts)、[local-model](../tests/e2e/local-model.spec.ts) |
| A05–A08 | 段落切分、屏外正文、目标语言、过滤、排版和交互 | [document](../tests/e2e/document.spec.ts)、[language](../tests/e2e/language.spec.ts)、[reading](../tests/e2e/reading.spec.ts) |
| A09 | 乱序、非法项、占位符、重试、原文被替换 | [retry](../tests/e2e/retry.spec.ts) 与下列结果对齐单测 |
| A10–A12 | 任务去重、重译、切页、暂停、超时与限流、账户停止、取消及恢复 | [controls](../tests/e2e/controls.spec.ts)、[page-selection](../tests/e2e/page-selection.spec.ts)、[outages](../tests/e2e/outages.spec.ts) |
| A13 | 不能注入或拒绝服务授权时无正文外发 | [reading](../tests/e2e/reading.spec.ts) |
| B22、B23 | 锚点、换文章、前进后退、刷新和关页。检查退避与在途请求、已显示内容、授权期间的旧命令 | [navigation](../tests/e2e/navigation.spec.ts) |

Vitest 覆盖[地址校验](../models/profile.test.ts)、[错误分类](../models/failure.test.ts)、[阅读单元](../translation/document.test.ts)、[语言筛选](../translation/language.test.ts)和[按标识对齐](../translation/response.test.ts)。先给可复现的输入和独立期望，再通过公开行为验证。保留真实浏览器对布局、权限和实际请求的检查。

## 测试能证明什么

- [浏览器夹具](../tests/e2e/extension.ts)在独立个人资料加载真实扩展并触发工具栏，[授权助手](../tests/e2e/permission.ts)操作原生授权。用合成网页和虚构凭据，检查用户可见结果、请求内容和次数。保留真实存储、后台、通信与 DOM。
- [模型模拟服务](../tests/e2e/mockModel.ts)在本机代理处理 HTTP(S)，使用 OpenSSL 生成临时证书，不向真实供应商转发。测试启动参数仅供隔离测试使用。遇到失败先检查 Chromium 版本、OpenSSL、构建目录和回环监听条件。
- 首版的 13 项独立审查复测、桌面 Chrome 补测和六个网站抽样是额外检查。常规测试命令不包含当时的临时脚本。匿名网页抽样使用本机编号回声，验证位置、样式、链接、代码和恢复，不评价语义。方法及已知波动见[六站记录](acceptance-v0.1.0.md#公开网页兼容性)。
- 真实服务需要适用的授权、可用模型和调用条件。记录服务、模型 ID、鉴权方式、试译和人工核对，不记录密钥。缺少条件写明未执行及原因。真实模型测试可能计费。

验收时另记提交、运行环境、完整命令、通过数、失败或未执行项、生产目录与 ZIP 一致性、凭据检查范围。审查修复后对受影响场景复测。纯文档变更可核对引用、原始来源、决策与版本归属以及 Git 差异，不把历史测试结果记作本次执行。
