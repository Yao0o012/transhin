# Transhin 文档索引与维护规则

第一次接手从 [AGENTS.md](../AGENTS.md) 开始。要使用扩展，请阅读[中英文安装说明](../README.md)。以下文档可以随仓库一起离线阅读，GitHub 上的任务状态和后续讨论需要联网核对。

## 哪份资料回答哪个问题

| 需要了解 | 首选资料与事实来源 | 维护时机 |
| --- | --- | --- |
| 为谁解决什么问题 | [产品愿景与需求](PRD.md)，依据已确认的产品目标 | 定位、核心场景或取舍原则改变时 |
| 具体决定过什么 | [Q1–Q50](product/decisions.md)保留四轮已确认决策及首版交付范围 | 新决定引用原编号和来源，注明替代或补充的内容，保留历史含义 |
| 哪些功能已交付，哪些是规划 | [根路线图](../ROADMAP.md)记录版本状态，[跨版本依赖](ROADMAP.md)说明分期关系 | 范围调整或版本实际验收、合入、发布时分别更新 |
| 术语是什么意思 | [领域术语表](../GLOSSARY.md) | 首次确认或消除歧义时更新定义，不写实现步骤 |
| 需求、验收与任务依赖 | [GitHub Issues](https://github.com/Yao0o012/transhin/issues) 的批准规格、最新确认评论和原生关系 | 需求或任务变化时先核对线上记录，归档时注明状态与来源 |
| 系统实际怎样运行 | 对应提交的源码、[工程清单](../package.json)、[扩展配置](../wxt.config.ts)及可复现测试，[架构](ARCHITECTURE.md)和[翻译引擎](architecture/translation-engine.md)负责导航 | 模块职责、消息、持久化、任务语义或请求协议改变时一起维护 |
| 重要方案为什么这样选 | 下列 ADR 记录动机、约束、取舍及来源 | 难以逆转、缺少背景容易误改且确有取舍的决策成立时 |
| 用户能看到什么，哪些数据会离开本机 | [使用说明](../README.md)、[数据处理说明](PRIVACY.md)，核对实际请求、存储、权限和界面 | 用户操作、权限、数据范围、接收方或保留方式改变时 |
| 如何开发、复测和交付 | [开发指南](DEVELOPMENT.md)、[测试指南](TESTING.md)、[协作流程](agents/workflow.md)与 [Issue 管理](agents/issue-tracker.md) | 工具版本、命令、测试方式、Skill 流程或协作约定改变时 |
| 哪些检查真正跑过 | 对应版本的审查、修复和验收记录，保留提交、范围、环境与例外 | 新增证据时附对应版本或修订，未执行的项目明确说明 |

## 架构决策

| 编号 | 为什么需要保留这个决定 |
| --- | --- |
| [0001 直连模型服务](adr/0001-direct-model-access.md) | 不运营中转带来的地址、权限和兼容成本 |
| [0002 本机保存密钥](adr/0002-local-credentials.md) | Q13 对重启便利性和未加密风险的取舍 |
| [0003 文档持有任务](adr/0003-document-task.md) | 面板随时关闭，阅读和任务仍要继续 |
| [0004 双语呈现](adr/0004-bilingual-rendering.md) | 在原文交互、准确对应、稳定排版与富文本之间取舍 |
| [0005 配置修订号](adr/0005-profile-revisions.md) | 旧任务、凭据和跨标签页限制不能影响新账户 |
| [0006 本地还原行内格式](adr/0006-local-inline-formats.md) | v0.3.0 扩展 0004 的纯文本呈现，区分格式降级和单段失败 |

ADR 用递增编号和具体英文短名。若改变已有方案，新 ADR 说明旧方案、替换理由、影响和批准来源，更新索引和受影响的引用，让历史可从 Git 追溯。不要把后来推断的动机写成最初的用户决定。

## 版本规格

v0.4.0 成本与性能见 [GitHub Issue #58](https://github.com/Yao0o012/transhin/issues/58)、[规格快照](specs/v0.4.0.md)和[版本衔接](ROADMAP.md#v040-的规格约定)。[32 个子任务与直接前置](specs/v0.4.0-tickets.md)记录拆分时的 64 条直接阻塞关系。可按 [D01–D42](specs/v0.4.0.md#v040-验收清单) 查找[对应任务与用户故事](specs/v0.4.0-tickets.md#按验收场景查找任务)。

- [审查与修复](reviews/v0.4.0.md)保留对 `fa63751..396d1c9` 的 [Standards 15 项](reviews/v0.4.0.md#standards)和 [Spec 9 项](reviews/v0.4.0.md#spec)，按各自编号追溯提交、验证及[回执恢复边界](reviews/v0.4.0.md#回执恢复的边界)。
- [验收记录](acceptance-v0.4.0.md)分别列出[首轮候选](acceptance-v0.4.0.md#首轮验收)、[首轮修复包](acceptance-v0.4.0.md#首轮修复包)、[补修包](acceptance-v0.4.0.md#补修包)和[授权修订后的全套](acceptance-v0.4.0.md#授权修订后整版复测)的结果。核对构建与 ZIP、三个旧版升级、桌面 Chrome、A 至 D 共 112 项场景和未验证项。C16、C23、B25、C31 按新口径判断。
- [性能对照](performance-v0.4.0.md#补修包复测)记录合成材料、请求数、实发段数、并发峰值、用量与耗时。对照[测试指南](TESTING.md#普通与无痕窗口的数据边界)复测缓存和无痕窗口。
- [翻译用量与额度](ARCHITECTURE.md#翻译用量与额度)说明预留、跨日与中断恢复。[整页译文缓存](architecture/translation-engine.md#整页译文缓存)和[权限与数据](PRIVACY.md)说明本机留存与回放。

v0.3.0 翻译质量见 [GitHub Issue #34](https://github.com/jnyer/transhin/issues/34)、[规格快照](specs/v0.3.0.md)和[版本衔接](ROADMAP.md#v030-的规格约定)。[23 个子任务与直接依赖](specs/v0.3.0-tickets.md)记录拆分时的 GitHub 关系。可按 [C01–C32 查找用户故事和具体任务](specs/v0.3.0-tickets.md#按验收场景查找任务)，核对 [#57](https://github.com/jnyer/transhin/issues/57) 的交付范围。

- [审查与修复](reviews/v0.3.0.md)保留 `517b651..6585ac0` 的 Standards 和 Spec 两份原始报告、逐项修复与独立复核。
- [整版复测中的重绘回归与补修](reviews/v0.3.0.md#整版复测中的重绘回归与补修)说明 `679b8fa` 的 C24/C25 用例未通过的原因及 `a7bcee6`、`992cc29` 的处理结果。
- [验收记录](acceptance-v0.3.0.md)区分[候选包](acceptance-v0.3.0.md#候选包与复测命令)与[两轮修复包](acceptance-v0.3.0.md#审查修复后复测)，列出安装、升级、A、B、C 三组场景、合成短文对照、原生入口和未测范围。

v0.2.0 日常阅读见 [GitHub Issue #16](https://github.com/jnyer/transhin/issues/16)、[规格快照](specs/v0.2.0.md)和 [17 个子任务与直接依赖](specs/v0.2.0-tickets.md)。可按 [B01–B25 查找对应任务](specs/v0.2.0-tickets.md#按验收场景查找任务)。

- [初次验收](acceptance-v0.2.0.md)按 B01–B25 和 A01–A13 记录观察结果。
- [代码审查与修复](reviews/v0.2.0.md)保留两份原始报告，并按原编号追溯两轮修复与独立复测。
- [审查修复后复测](acceptance-v0.2.0.md#审查修复后复测)列出受测提交、实测包校验值、站点屏蔽和剩余验证缺口。

## 首版追溯

| 阶段 | 本地资料 | 对照来源 |
| --- | --- | --- |
| 需求与拆分 | [完整规格](specs/v0.1.0.md)、[子任务与直接依赖](specs/v0.1.0-tickets.md) | [Issue #1](https://github.com/jnyer/transhin/issues/1) 与 #2–#15 |
| 审查与修复 | [两份报告和修复对照](reviews/v0.1.0.md) | 从 `e024e74` 审查到 `0fdd442`，修复提交 `21e911b` |
| 验收与合入 | [实际结果和未执行项](acceptance-v0.1.0.md) | [完成说明](https://github.com/jnyer/transhin/issues/1#issuecomment-8073555154)与 [b76a6ba](https://github.com/jnyer/transhin/commit/b76a6ba94cea55e21713fae303316b8d163f1ddf) |

## 变化与冲突怎么处理

1. 先区分计划、规格要求、当前行为和已验证结果。早期访谈中的排期若被后来明确批准的版本规格收窄，同时保留长期决定与实际分期。
2. 当前行为以代码和可重复的观察为准，期望行为以相应版本的经确认规格为准。两者有差异时写清复现、来源、影响和未决点。不要根据实现倒改需求，也不要把规划当作当前能力。
3. 新版另存 `docs/specs/vX.Y.Z.md`、对应子任务快照、`docs/reviews/vX.Y.Z.md` 和 `docs/acceptance-vX.Y.Z.md`。保留历史正文中的原始勾选状态。若归档后有变更，标明修订来源，不静默替换旧证据。
4. 离线可据快照接手已归档版本。缺少实时任务状态、原始授权或量化参数时明确标记“未核对”“待确认”或“未执行”，需要用户取舍时再询问。
5. 提交前从仓库根目录检查内部链接、编号、相对路径、命令和 Git 差异。对照新旧版本状态、测试结论、敏感信息及实际暂存文件。可用 `git diff --cached --check` 与 `git diff --cached --name-status`。保持中文说明为主，涉及使用与安装的变更同步维护 README 中英文两部分。
