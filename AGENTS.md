# Transhin 项目接手指南

Transhin（Translate EveryThing）是桌面 Chrome 双语阅读扩展。用户选择模型与目标语言，译文显示在对应原文下方。项目以中文记录开发决策，代码命名用英文。

## 新会话从这里开始

1. 先运行 `git status --short --branch`、`git log -1 --oneline` 和 `git remote -v`，确认当前任务、工作区修改与目标仓库。当前 GitHub 仓库为 `Yao0o012/transhin`，旧地址为 `jnyer/transhin`，默认分支为 `main`。不要覆盖已有改动。
2. 读 [GLOSSARY.md](GLOSSARY.md)、[路线图](ROADMAP.md)、[文档索引](docs/README.md)和相关 [ADR](docs/README.md#架构决策)，再探索代码。按需核对[产品愿景](docs/PRD.md)和 [Q1–Q50](docs/product/decisions.md)。不要重复询问已经确定的选择。
3. 从 GitHub 获取当前任务正文、评论与依赖。离线时使用仓库快照，注明实时状态未经核对。先辨明目标版本、已实现行为、范围外事项与尚需决定的内容，再开始具体工作。
4. 根据任务阅读[系统架构](docs/ARCHITECTURE.md)、[翻译引擎](docs/architecture/translation-engine.md)和[权限与数据](docs/PRIVACY.md)。从[工作流](docs/agents/workflow.md)选择适用步骤。仅需修复或维护文档时不必重新进行完整产品访谈。

在仓库根目录可用下列只读命令核对项目与任务。最后一行以 v0.4.0 为例，处理新任务时换成对应编号。

```sh
gh repo view --json nameWithOwner,defaultBranchRef
gh issue list --state open
gh issue view 58 --json number,title,body,labels,comments,state,blockedBy,subIssues
```

## 版本基线与下一阶段

- v0.1.0 的 [#1 规格](docs/specs/v0.1.0.md)及 [14 个子任务](docs/specs/v0.1.0-tickets.md)已完成，验收基线为 `b76a6ba`。首版为本地加载版。阅读[审查修复](docs/reviews/v0.1.0.md)与[验收结果](docs/acceptance-v0.1.0.md)时注意区分早期候选版和修复版。真实模型联调未执行。
- v0.2.0 本地加载版覆盖划词、快捷键、动态正文和可视区域调度。`517b651` 是 v0.3.0 的审查基线。对照 [#16 规格](docs/specs/v0.2.0.md)、[17 个子任务](docs/specs/v0.2.0-tickets.md)、[实测环境与缺口](docs/acceptance-v0.2.0.md)和[阶段衔接](docs/ROADMAP.md)核对旧版行为。
- v0.3.0 本地加载版支持相邻段落上下文、翻译风格与自定义提示词、用户术语表和译文富文本还原。见 [#34 规格](docs/specs/v0.3.0.md)和 [23 个子任务](docs/specs/v0.3.0-tickets.md)。[审查与修复](docs/reviews/v0.3.0.md)区分受审提交 `6585ac0`、首轮修复 `679b8fa` 和补修 `992cc29`。查阅[候选包 `86c9ce1`](docs/acceptance-v0.3.0.md#候选包与复测命令)与[两轮修复包](docs/acceptance-v0.3.0.md#审查修复后复测)的实测结果及未验证项。
- v0.4.0 成本与性能在本地 `integration/v0.4.0` 集成。`main` 仍为 `fa63751`。见 [#58 规格](docs/specs/v0.4.0.md)和 [32 个子任务](docs/specs/v0.4.0-tickets.md)。[两份审查与修复](docs/reviews/v0.4.0.md)区分受审提交 `396d1c9`、首轮修复 `454b731` 和回执恢复补修 `de83977`。`d11c14a` 在此基础上[修订授权测试](docs/acceptance-v0.4.0.md#授权测试修订)，未改生产代码。分别查阅[首轮候选](docs/acceptance-v0.4.0.md#首轮验收)、[首轮修复包的两项超时](docs/acceptance-v0.4.0.md#首轮修复包的浏览器复测)、[补修包](docs/acceptance-v0.4.0.md#补修包)与[授权修订后的全套](docs/acceptance-v0.4.0.md#授权修订后整版复测)和[受控性能对照](docs/performance-v0.4.0.md#补修包复测)。普通窗口默认保存合格译文。区分上下文组与批次、同任务复用与跨任务命中、预留与已用。回归旧行为时核对 C16、C23、B25 和 C31 的新口径。
- 本次仅本地交付，未推送、未合入 `main`、未正式发布。GitHub #58–#90 保持开放。获得推送授权并完成推送后，再按[协作流程](docs/agents/workflow.md#如何协作)回读依赖、说明完成依据并依次关闭，父任务最后。
- 分别核对候选验收、审查修复、集成、合入 `main`、任务关闭和正式发布的状态。v0.5.0 个性化仍属规划，开始实施前先核对相应规格和授权。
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
