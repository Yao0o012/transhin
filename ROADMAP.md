# Transhin 路线图

**v0.2.0 本地加载版已完成审查修复和受控环境复测。** [验收记录](docs/acceptance-v0.2.0.md#审查修复后复测)列出构建、首版升级、站点屏蔽和仍需补测的入口。[首版代码与验收记录](https://github.com/jnyer/transhin/commit/b76a6ba94cea55e21713fae303316b8d163f1ddf) 已合入 `main`，[#1 及 14 个子任务](docs/specs/v0.1.0-tickets.md) 已完成。未发布正式版，未上架 Chrome Web Store。每个阶段都以可在 Chrome 本地加载为目标。

依据 [Q38](docs/product/decisions.md#q38)、[Q49](docs/product/decisions.md#q49) 和 [#1 的版本范围](docs/specs/v0.1.0.md#out-of-scope)。v0.2.0 已有[开发规格和验收清单](docs/specs/v0.2.0.md)，后续版本仍按产品方向列出。尚无确定发布日期或工期。

| 版本 | 状态 | 读者获得的能力 | 相关决策 |
| --- | --- | --- | --- |
| v0.1.0 翻译核心 | 已合入，已验收 | 配置自有模型、测试翻译、选择目标语言、整页双语、任务控制、恢复原文 | [首版规格](docs/specs/v0.1.0.md) · [实测范围](docs/acceptance-v0.1.0.md) |
| v0.2.0 日常阅读 | [#16](https://github.com/jnyer/transhin/issues/16) · [17 个子任务](docs/specs/v0.2.0-tickets.md) · [修复后复测](docs/acceptance-v0.2.0.md#审查修复后复测) | 选中词句后主动翻译、语境释义、独立划词模型、右键和快捷键。可视区域优先，预取两屏，跟进新增及稳定后的变化文字 | Q6、Q7、Q9、Q11、Q16、Q19、Q20、Q29、Q41 |
| v0.3.0 翻译质量 | 规划中 | 多段上下文、风格与提示词、用户术语表、译文富文本还原 | Q14、Q15、Q17、Q18、Q44 |
| v0.4.0 成本与性能 | 规划中 | 本地缓存、批量与并发控制、用量统计、单页和每日额度保护 | Q21、Q22、Q41、Q48 |
| v0.5.0 个性化 | 规划中 | 按站点授权与规则、自动翻译、可选悬浮按钮、样式预览及导入导出 | Q7、Q20、Q27、Q30–Q32、Q46、Q47 |
| v1.0.0 正式版准备 | 规划中 | 完整兼容性回归、开源与发布文档、商店上架准备 | Q1、Q37、Q38、Q50 |

## 接手 v0.2.0

先读取 [#16 正文、评论和依赖](https://github.com/jnyer/transhin/issues/16)，离线可查[规格快照](docs/specs/v0.2.0.md)。结合 [50 项决策](docs/product/decisions.md)、[跨版本约束](docs/ROADMAP.md)和[翻译引擎](docs/architecture/translation-engine.md)核对以下变化。

1. B01–B12 覆盖临时访问、划词浮窗、独立模型和快捷键。首次调用可走右键或快捷键，长期网站授权留在 v0.5.0。
2. B13–B20 覆盖可视区域优先、两屏预取、稳定判定、重复请求和进度。首版 GitHub 节点替换的观察见[验收记录](docs/acceptance-v0.1.0.md#公开网页兼容性)。
3. B21–B25 覆盖任务控制、页面切换、账户限制及隐私。按[验收场景查找任务](docs/specs/v0.2.0-tickets.md#按验收场景查找任务)，依照[协作流程](docs/agents/workflow.md)核对 GitHub 直接前置的最新状态。
