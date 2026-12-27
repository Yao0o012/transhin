# Transhin 路线图

**v0.4.0「成本与性能」已在本地 `integration/v0.4.0` 集成。** [#58 规格](docs/specs/v0.4.0.md)覆盖普通窗口本地缓存、相邻正文合批、跨窗口并发、用量统计和两项额度。按[中英文说明](README.md)从本地分支构建或加载解压目录。分别查阅[首轮候选的失败和复测](docs/acceptance-v0.4.0.md#首轮验收)、[两份审查与修复](docs/reviews/v0.4.0.md)、[修复后验收](docs/acceptance-v0.4.0.md#授权修订后整版复测)及[长文对照](docs/performance-v0.4.0.md#补修包复测)。

本次仅本地交付。`d11c14a` 的全套 571/571 通过，112 项场景中 [5 项仍属部分验证](docs/acceptance-v0.4.0.md#平台和入口缺口)。尚未推送，未合入 `main`，未打标签、正式发布或上架。GitHub #58–#90 保持开放。待授权推送并核对远端提交后，再按[直接前置](docs/specs/v0.4.0-tickets.md#任务与直接前置)说明完成依据并依次关闭子任务，最后关闭 #58。

v0.3.0「翻译质量」已合入并推送至 [`main` 的 `fa63751`](https://github.com/Yao0o012/transhin/commit/fa63751c81bc7f8c3bd34b78e2d0c351ce867b3f)。[审查记录](docs/reviews/v0.3.0.md)追溯两轮修复和独立复核。[验收记录](docs/acceptance-v0.3.0.md)列出 70 项场景中的 65 项通过和 5 项部分验证。

[v0.2.0 本地加载版](https://github.com/jnyer/transhin/commit/517b65163a2bc39426e26aa8dd0958981a1de3b6)已合入 `main`，[验收记录](docs/acceptance-v0.2.0.md#审查修复后复测)列出构建、首版升级、站点屏蔽和仍需补测的入口。未发布正式版，未上架 Chrome Web Store。

依据 [Q38](docs/product/decisions.md#q38)、[Q49](docs/product/decisions.md#q49) 和 [#1 的版本范围](docs/specs/v0.1.0.md#out-of-scope)。每个阶段都以可在 Chrome 本地加载为目标，后续版本尚无确定发布日期或工期。

| 版本 | 状态 | 读者获得的能力 | 相关决策 |
| --- | --- | --- | --- |
| v0.1.0 翻译核心 | 已合入，已验收 | 配置自有模型、测试翻译、选择目标语言、整页双语、任务控制、恢复原文 | [首版规格](docs/specs/v0.1.0.md) · [实测范围](docs/acceptance-v0.1.0.md) |
| v0.2.0 日常阅读 | [#16](https://github.com/jnyer/transhin/issues/16) · [17 个子任务](docs/specs/v0.2.0-tickets.md) · [修复后复测](docs/acceptance-v0.2.0.md#审查修复后复测) | 选中词句后主动翻译、语境释义、独立划词模型、右键和快捷键。可视区域优先，预取两屏，跟进新增及稳定后的变化文字 | Q6、Q7、Q9、Q11、Q16、Q19、Q20、Q29、Q41 |
| v0.3.0 翻译质量 | [规格 #34](https://github.com/jnyer/transhin/issues/34) · [23 个子任务](docs/specs/v0.3.0-tickets.md) · [修复后复测](docs/acceptance-v0.3.0.md#审查修复后复测) | 相邻段落上下文、翻译风格与自定义提示词、用户术语表、译文富文本还原 | Q14、Q15、Q17、Q18、Q44、Q46 |
| v0.4.0 成本与性能 | [规格 #58](https://github.com/Yao0o012/transhin/issues/58) · [32 个子任务](docs/specs/v0.4.0-tickets.md) · [修复后复测](docs/acceptance-v0.4.0.md#授权修订后整版复测) | 本地缓存、批量与并发控制、用量统计、单页和每日额度保护 | Q21、Q22、Q41、Q48 |
| v0.5.0 个性化 | 规划中 | 按站点授权与规则、自动翻译、可选悬浮按钮、样式预览及导入导出 | Q7、Q20、Q27、Q30–Q32、Q46、Q47 |
| v1.0.0 正式版准备 | 规划中 | 完整兼容性回归、开源与发布文档、商店上架准备 | Q1、Q37、Q38、Q50 |

## 接手 v0.4.0

先核对 [#58 正文、评论和依赖](https://github.com/Yao0o012/transhin/issues/58)，离线可查[规格快照](docs/specs/v0.4.0.md)。[版本衔接](docs/ROADMAP.md#v040-的规格约定)说明上下文分组、跨标签页并发、缓存与额度的边界。对照 [D01–D42](docs/specs/v0.4.0.md#v040-验收清单) 和[验收记录](docs/acceptance-v0.4.0.md)逐项核对升级、缓存、调度、用量、额度及权限。

拆分时 [#59–#62](docs/specs/v0.4.0-tickets.md#从哪些任务开始) 无前置，分别覆盖单段缓存、相邻正文合批、跨窗口并发和整页用量。后续按[任务与直接前置](docs/specs/v0.4.0-tickets.md#任务与直接前置)核对 GitHub 最新状态。[#90](https://github.com/Yao0o012/transhin/issues/90) 负责整版验收与双语交付。复测时需按[测试指南](docs/TESTING.md#整版复测)提供三个旧版的实际构建。

## v0.3.0 回归基线

先核对 [#34 正文、评论和依赖](https://github.com/jnyer/transhin/issues/34)，离线可查[规格快照](docs/specs/v0.3.0.md)。结合[阶段衔接](docs/ROADMAP.md#v030-的规格约定)和[当前引擎](docs/architecture/translation-engine.md)核对规则与版本边界。

[#57](https://github.com/jnyer/transhin/issues/57) 对照 [C01–C32 清单](docs/specs/v0.3.0.md#v030-验收清单)和既往 A、B 两组场景验收。用[任务索引](docs/specs/v0.3.0-tickets.md#按验收场景查找任务)追溯直接前置。分别查阅[候选包 `86c9ce1`](docs/acceptance-v0.3.0.md#候选包与复测命令)与[第二轮修复包 `992cc29`](docs/acceptance-v0.3.0.md#第二轮修复包)的实测结果。合入、任务关闭与发布分别核对。

- C01–C14 验证设置和升级、翻译规则的优先级、术语匹配及划词接收方。
- C15–C25 验证上下文组合、逐段校验、同文复用、动态任务和失败隔离。
- C26–C32 验证译文富文本、纯文本回退、恢复原文及普通和无痕窗口的数据边界。

## v0.2.0 回归基线

先读取 [#16 正文、评论和依赖](https://github.com/jnyer/transhin/issues/16)，离线可查[规格快照](docs/specs/v0.2.0.md)。结合 [50 项决策](docs/product/decisions.md)、[跨版本约束](docs/ROADMAP.md)和[翻译引擎](docs/architecture/translation-engine.md)核对以下变化。

1. B01–B12 覆盖临时访问、划词浮窗、独立模型和快捷键。首次调用可走右键或快捷键，长期网站授权留在 v0.5.0。
2. B13–B20 覆盖可视区域优先、两屏预取、稳定判定、重复请求和进度。首版 GitHub 节点替换的观察见[验收记录](docs/acceptance-v0.1.0.md#公开网页兼容性)。
3. B21–B25 覆盖任务控制、页面切换、账户限制及隐私。按[验收场景查找任务](docs/specs/v0.2.0-tickets.md#按验收场景查找任务)，依照[协作流程](docs/agents/workflow.md)核对 GitHub 直接前置的最新状态。
