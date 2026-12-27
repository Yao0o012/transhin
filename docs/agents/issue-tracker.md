# GitHub Issues

Transhin 的规格和任务存放在 `Yao0o012/transhin` 的 GitHub Issues。旧地址为 `jnyer/transhin`。使用 `gh` 操作。

## 仓库与任务

- 每次会话首次创建 Issue 前，用 `gh repo view --json nameWithOwner` 确认目标为 `Yao0o012/transhin`。若不一致，先向用户核实。
- 发布规格或任务时，用 `gh issue create --title "<标题>" --body-file -` 从标准输入读取正文。
- 读取任务及讨论时，用 `gh issue view <编号> --json number,title,body,labels,comments`。
- 用 `gh issue list --state open` 查询待处理任务，按需增加标签筛选。
- 用 `gh issue comment` 追加说明，用 `gh issue edit` 更新标签。关闭任务前先说明原因，再用 `gh issue close` 关闭。

## 父子任务与依赖

- 创建子任务时指定 `--parent <父任务编号>`，已有任务用 `gh issue edit <父任务编号> --add-sub-issue <子任务编号>` 关联。
- 创建任务时用 `--blocked-by <前置任务编号>` 声明依赖，已有任务用 `gh issue edit <任务编号> --add-blocked-by <前置任务编号>`。
- 用 `gh issue view <编号> --json blockedBy` 检查前置任务。全部关闭后才视为解除阻塞。
- 原生关系不可用时，在正文顶部用 `Part of #<编号>` 或 `Blocked by: #<编号>` 记录关系。

## Pull requests

**PRs as a request surface: no.**
