# WSC 开关复测完整证据表（7 样本）

日期：2026-12-16
方法：同一压缩前上下文 + 同一份模型答案，单开关翻转子，7 任务类型样本各一次。
基线 A5（字符）：c30d 3436 / lognoisy 6969 / long40 9915 / constraint 10210 / feature 10277 / refactor 6897 / bugfix 5406
全关（对照）：7861 / 10242 / 10844 / 11796 / 12485 / 8223 / 7629

## 一、稳定正收益（7/7 一致）

| 开关 | 关掉后增量（7 样本） | 结论 |
|---|---|---|
| `passageCompactLabels` | +28 × 7（全部） | 稳定正收益 |
| `passageCompactNotes` | +52 × 7（全部） | 稳定正收益 |
| `evidenceIndexCompact` | +34 ~ +213 × 7 | 稳定正收益 |
| `ledgerScope` | **+2000 ~ +3969 × 7**（c30d 3436→7405） | 最大单项收益 |
| `evidenceIndexHardRows=2` | +179 ~ +213 × 7 | 稳定正收益（删 kind 取舍） |
| `payloadWorkingsetBodies=current` | +366 ~ +1864 × 6；constraint −210（假象） | 6/7 正收益 |
| `checkSummary` | 5/7 增大 +11~+70；2/7 无差异 | 多数正收益 |

## 二、场景相关（部分样本有效）

| 开关 | 效果 | 结论 |
|---|---|---|
| `errorPinActionable` | c30d +225、constraint +225，其余 5 样本 0 | 仅"有未解决错误"时有效 |
| `payloadWorkingsetFiles=3` | 文件多的 5 样本 +114~+1144；2 样本 0 | 仅文件多时有效 |
| `openCategories` | constraint −331，其余 0 | 仅 constraint 场景 |
| `docStructure` | constraint −500，其余 0 | 仅文档型场景 |
| `passageLatestDedupe` | 7/7 减小 −42~−286 | 有收益但动 salience |

## 三、零效果（7/7 完全无差异）

| 开关 | 结果 |
|---|---|
| `progressBoard` | 0 差异 × 7（这些样本无进度内容） |
| `requirementTargets` | 0 差异 × 7 |
| `modelNext` | 0 差异 × 7（固定答案下不生效） |
| `payloadStateNarrative` | 0 差异 × 7（提取侧开关，固定答案无效） |
| `payloadBackfill` | 0 差异 × 7（同上） |
| `extractDelta` | 0 差异 × 7（同上） |

## 四、纯增开销（无收益）

| 开关 | 结果 | 结论 |
|---|---|---|
| `closureRule` | 打开后 +56~+81 × 7 | 纯增字符，注释也说 E4 T3 无效果 |
| `omittedTopics` | 打开后 +47~+79 × 7 | 透明度开关，非降噪，增体积 |

## 五、无法在本 harness 测

| 开关 | 原因 |
|---|---|
| `passageHead` | replay 未实现 passageHead（代码显式 throw） |
| `requirementBoard` | replay 未实现 requirementBoard（同理） |

## 分流结论（按你的三条规则）

### A. 建议：默认开 + 删开关（稳定正收益）
`passageCompactLabels`、`passageCompactNotes`、`evidenceIndexCompact`、`ledgerScope`、`checkSummary`
（**注意**：`ledgerScope` 收益最大，但它会归档旧任务事实；删开关前需确认这不是"隐藏信息"）

### B. 建议：直接删代码（多次实验无效果/纯增开销）
- `closureRule`：7/7 纯增 +56~+81，代码注释也记录 E4 T3 无效果（3/6 vs 3/6）→ **删除**
- `progressBoard`：7/7 零差异（本轮样本无进度内容），但 round1 曾显示 −753B 收益（移除零增量重复）→ **证据冲突，需再测**
- `requirementTargets`：7/7 零差异 → 但只影响"无路径请求"，样本里可能没有 → **证据不足，需专门样本**
- `modelNext` / `payloadStateNarrative` / `payloadBackfill` / `extractDelta`：固定答案下必然 0 差异，**不能据此删**，必须真实调模型重测

### C. 保留（场景相关，不删不默认）
`errorPinActionable`、`payloadWorkingsetFiles`、`openCategories`、`docStructure`、`passageLatestDedupe`（取舍）、`omittedTopics`（透明度）、`evidenceIndexHardRows`（回查入口取舍）

### D. 无法测（保持现状）
`passageHead`、`requirementBoard`
