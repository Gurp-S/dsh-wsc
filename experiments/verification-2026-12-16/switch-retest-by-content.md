# WSC 开关按"省掉什么"重新分级（7 样本 × 段落级）

日期：2026-12-16
口径：不再只看字符差，而是拆出**每个开关省掉的是哪一段、那段是什么内容**，再判"机械冗余 / 信息载体"。
基线：A5 配置。`bl_A5_*`。
方法：`sec_diff.js` 按段落算差值（正 = 关掉后变大 = 开着省下的字符）。

## 分级定义

- **A 机械冗余**：省掉的是重复措辞、密文、静态标签、包装。语义/信息不丢 → 可默认开、删开关。
- **B 信息载体**：省掉的是回查入口、旧任务事实、文件路径、正文。信息不可见（虽可回查）→ 取舍型，不能盲目删。
- **C 纯增开销**：开比关更费字符，且不带来信息 → 可删。
- **D 无效**：开/关对输出零差异（或固定答案下测不出）→ 不能据此删。

## 逐开关结论

### A 类：机械冗余（建议默认开 + 删开关）

| 开关 | 省在哪段 | 省掉的具体文本 | 判据 |
|---|---|---|---|
| `passageCompactLabels` | latest +8, requirements +12, ledger +2, evidence +6（7/7） | `Latest request`→`Latest`；`(verbatim from the session log; authoritative over the workspace)`→`(verbatim; session log; authoritative over workspace)`；`(fetch by key)`→`(by key)` | 纯静态标签，语义保留 |
| `passageCompactNotes` | ledger +14/+52（7/7） | `archived outside the current request's scope.`→`archived outside current scope;`；`folded into the current state; their sources stay in the journal.`→`folded; sources in journal.` | 措辞压缩，计数+journal 指针都在 |
| `evidenceIndexCompact` | evidence +34~+213（7/7） | 关掉后 E1 从 40 字摘要变成整段原文+terms 密文（几百字） | 省掉的是长摘要+terms 密文，回查号 E1/#9189 保留 |

### C 类：纯增开销（建议删代码）

| 开关 | 结果 | 判据 |
|---|---|---|
| `closureRule` | 打开后 evidence 段 +81 × 7 | 只加一句规则文本，无信息增量；代码注释也记录 E4 T3 无效果（3/6 vs 3/6） |

### B 类：信息载体（取舍型，需你定）

| 开关 | 省在哪段 | 省掉什么 | 代价 |
|---|---|---|---|
| `ledgerScope` | ledger **+618~+3969 × 7** | 关掉后 ledger 从 8 条→**46 条**：多出 attachment-picker、diagnostics、pending-attachments 等**旧任务事实** | 省的是"与当前请求无关的旧事实"；可回查但不可见 = judge 说的"归档不透明" |
| `evidenceIndexHardRows=2` | evidence +129~+213 × 7 | 索引从 2 条→6 条：省掉 E4/E5/E6/E7 四条回查入口 | 丢回查入口 |
| `payloadWorkingsetBodies=current` | workingset +366~+1864 × 6；constraint −210（假象） | 省掉只读文件的正文（保留路径+read#）；constraint 反常是 README 整条被 sectionCap 挤掉 | 正文可重读，但多一步 |
| `payloadWorkingsetFiles=3` | workingset +251~+1144 × 5 | 省掉第 4-6 条文件路径 | 丢文件面 |
| `errorPinActionable` | unresolved +225 × 2（仅 c30d/constraint） | 省掉"无 address 的未解决错误" | 可能隐藏真实错误 |
| `checkSummary` | checks +11~+70 × 5 | 关掉后用首行输出替代 pass/fail 计数 | pass/fail 计数更可判断 |
| `openCategories` | open −331 × 1（仅 constraint） | 开则加 Acceptance/Blocker 前缀（**开更费字符**） | 分类可读性 vs 体积 |
| `docStructure` | workingset −500 × 1（仅 constraint） | 开则文档保留大纲（**开更费字符**） | 结构可读性 vs 体积 |
| `passageLatestDedupe` | latest **−42~−286 × 7** | 省掉与某条需求完全重复的 Latest banner | 丢 salience（最新任务提示） |
| `omittedTopics` | ledger +47~+79 × 7（开更费） | 开则归档行加主题词 | 透明度 vs 体积 |

### D 类：无效/测不出（不能据此删）

| 开关 | 结果 | 原因 |
|---|---|---|
| `progressBoard` | 0 差异 × 7 | 本轮 7 样本无进度内容；但 round1 曾 −753B，**证据冲突** |
| `requirementTargets` | 0 差异 × 7 | 只影响"无路径请求"，这些样本没有 |
| `modelNext` | 0 差异 × 7 | 作用于提取提示词，固定缓存答案下不生效 |
| `payloadStateNarrative` | 0 差异 × 7 | 同上（提取侧） |
| `payloadBackfill` | 0 差异 × 7 | 同上（提取侧） |
| `extractDelta` | 0 差异 × 7 | 同上（提取侧） |
| `passageHead` | replay 抛错 | harness 未实现 |
| `requirementBoard` | replay 抛错 | harness 未实现 |

## 结论

- **可以立刻做的（A + C）**：`passageCompactLabels`、`passageCompactNotes`、`evidenceIndexCompact` 默认开+删开关；`closureRule` 直接删。这 4 个都是"省的是机械冗余或纯加开销"，无信息损失。
- **不能删的（B）**：`ledgerScope`（省旧任务事实）、`evidenceIndexHardRows`（省回查入口）、`passageLatestDedupe`（省 salience）——这三个收益数字最大，但都是"拿信息换体积"，属产品取舍。
- **需要真实调模型才能判的（D 提取侧 4 个）**：`modelNext`、`payloadStateNarrative`、`payloadBackfill`、`extractDelta`。固定答案下 0 差异是必然，不能据此处理。
- **证据冲突待查**：`progressBoard`（0 差异 vs 历史 −753B）。
