# Transhin 项目接手指南

Transhin（Translate EveryThing）是桌面 Chrome 双语阅读扩展。用户选择模型与目标语言，译文显示在对应原文下方。项目以中文记录开发决策，代码命名用英文。

## 新会话从这里开始

1. 先运行 `git status --short --branch`、`git log -1 --oneline` 和 `git remote -v`，确认当前任务、工作区修改与目标仓库 `jnyer/transhin`。默认分支为 `main`。不要覆盖已有改动。
2. 读 [GLOSSARY.md](GLOSSARY.md)、[路线图](ROADMAP.md)、[文档索引](docs/README.md)和相关 [ADR](docs/README.md#架构决策)，再探索代码。按需核对[产品愿景](docs/PRD.md)和 [Q1–Q50](docs/product/decisions.md)。不要重复询问已经确定的选择。
3. 从 GitHub 获取当前任务正文、评论与依赖。离线时使用仓库快照，注明实时状态未经核对。先辨明目标版本、已实现行为、范围外事项与尚需决定的内容，再开始具体工作。
4. 根据任务阅读[系统架构](docs/ARCHITECTURE.md)、[翻译引擎](docs/architecture/translation-engine.md)和[权限与数据](docs/PRIVACY.md)。从[工作流](docs/agents/workflow.md)选择适用步骤。仅需修复或维护文档时不必重新进行完整产品访谈。

在仓库根目录可用下列只读命令核对项目与任务。最后一行以首版为例，处理新任务时换成对应编号。

```sh
gh repo view --json nameWithOwner,defaultBranchRef
gh issue list --state open
gh issue view 1 --json number,title,body,labels,comments,state,blockedBy,subIssues
```

## 版本基线与下一阶段

- v0.1.0 的 [#1 规格](docs/specs/v0.1.0.md)及 [14 个子任务](docs/specs/v0.1.0-tickets.md)已完成，验收基线为 `b76a6ba`。首版为本地加载版。阅读[审查修复](docs/reviews/v0.1.0.md)与[验收结果](docs/acceptance-v0.1.0.md)时注意区分早期候选版和修复版。真实模型联调未执行。
- v0.2.0 本地加载版覆盖划词、快捷键、动态正文和可视区域调度。接手时对照 [#16 规格](docs/specs/v0.2.0.md)、[17 个子任务](docs/specs/v0.2.0-tickets.md)、[实测环境与缺口](docs/acceptance-v0.2.0.md)和[阶段衔接](docs/ROADMAP.md)。合入、发布及任务关闭状态分别核对。后续路线图不等同于已批准的实施任务。
- 不依赖已有聊天、未跟踪的 `.output/` 或某台电脑的 Skill 目录。开发环境和命令见[开发指南](docs/DEVELOPMENT.md)，按行为选测试见[测试指南](docs/TESTING.md)。

## 开发与交付

- 保护密钥和网页正文。自动化使用合成内容、虚构凭据和本机模拟模型。真实凭据、付费调用及真实服务联调需有明确授权。
- 对照用户可观察行为验证变更，记录执行过的检查和未验证项。需求、实现与文档冲突时按[维护规则](docs/README.md#变化与冲突怎么处理)处理。
- 采用 Conventional Commits。按本次任务授权决定提交、推送、合并与发布范围。合入 `main` 不代表发布正式版。

## Agent skills

### Issue tracker

Transhin 的规格和任务统一使用 GitHub Issues 管理。见 [Issue 与依赖管理](docs/agents/issue-tracker.md)。

### Triage labels

Transhin 使用五个默认状态标签管理 Issue。见 [标签含义](docs/agents/triage-labels.md)。

### Domain docs

Transhin 共用根目录的 `GLOSSARY.md` 和 `docs/adr/`。见 [领域文档规则](docs/agents/domain.md)。
