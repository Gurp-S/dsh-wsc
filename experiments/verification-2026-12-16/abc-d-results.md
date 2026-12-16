# A/B/C 改造与 D 类验证结果

日期：2026-12-16

## 一、已实施的改造（13 个开关消失）

### A：有收益 → 默认开 + 删开关（3）
| 开关 | 现状 |
|---|---|
| `passageCompactLabels` | 硬编码 true |
| `passageCompactNotes` | 硬编码 true |
| `evidenceIndexCompact` | 硬编码 true |

### C：纯增开销 → 删代码（1）
| 对象 | 删除内容 |
|---|---|
| `closureRule` | schema、映射、engine 传参、`CLOSURE_RULE` 导出、`renderPassage({rules})` 参数、1 个测试 |

保留 `NUDGE_AFTER`/`nudgeText`（另一套已实测有效机制）。

### B：有收益 → 默认开 + 删开关（6）
| 开关 | 新固定值 | 依据 |
|---|---|---|
| `passageLatestDedupe` | true | 7/7 −42~−286，文本已在需求列表，不丢信息 |
| `checkSummary` | true | 5/7 −11~−70，信息更可判断且更短 |
| `ledgerScope` | true | 7/7 −618~−3969，隐藏与当前请求无关的旧任务事实 |
| `errorPinActionable` | true | 2/7 −225（有未解决错误时） |
| `evidenceIndexHardRows` | 2 | 7/7 −129~−213 |
| `payloadWorkingsetFiles` | 3 | 5/7 −114~−1144 |

### B：无收益（开更费字符）→ 删功能代码（3）
| 对象 | 删除内容 |
|---|---|
| `openCategories` | schema、映射、`categorizeState` 调用、`lib/state-categories.js`、`tests/state-categories.test.mjs` |
| `docStructure` | schema、映射、workingset-v2/workingset 分支、`tests/doc-structure.test.mjs` |
| `omittedTopics` | schema、映射、`omittedTopicCounts`/`topicText` 及渲染分支 |

注意：这三个是"开更费字符"（constraint 上 openCategories +331、docStructure +500、omittedTopics +75），删除 = 更小，但也失去了分类前缀、文档大纲、归档主题词这三项可读性。

### 测试
`npm test`：**458 项，454 通过**。4 个失败在纯净 1.2.1 基线同样失败（`/tmp` 路径下 workspace root 判定），与本次改动无关。

## 二、B 改造的实际效果（新默认 vs 旧 A5，7 样本）

| 样本 | 旧 A5 | 新默认 | 变化 |
|---|---:|---:|---:|
| c30d | 3,436 | 3,394 | −42 |
| lognoisy | 6,969 | 6,683 | −286 |
| long40 | 9,915 | 9,754 | −161 |
| constraint | 10,210 | 9,205 | **−1,005** |
| feature | 10,277 | 10,103 | −174 |
| refactor | 6,897 | 6,611 | −286 |
| bugfix | 5,406 | 5,320 | −86 |

**7/7 全部变小**。constraint 降幅最大（−1005），主要来自删除 docStructure(+500)、openCategories(+331)、omittedTopics(+75)。

## 三、D 类真实调用验证（4 开关 × 2 样本，各 1 rep）

对照（同配置、不含 D 开关）：c30d 3,394 / feature 10,103。

| 开关 | c30d | feature | 结论 |
|---|---:|---:|---|
| `modelNext` | +213 | +974 | 变大 |
| `payloadStateNarrative` | −215 | −86 | 变小 |
| `payloadBackfill` | +221 | −336 | **符号相反** |
| `extractDelta` | +532 | −639 | **符号相反** |

**结论：D 类无法判断，不能删。**
原因：这些开关改的是**提取提示词**，每次真实调用模型都会重新生成答案；字符差里混入了模型采样波动。两个样本符号都相反，说明 1 rep 根本不足以分离信号。
（`extractDelta` 在 c30d 曾出现模型未返回 JSON 而失败，也说明这类调用本身有波动。）

要判定 D 是否有收益，至少需要 **每开关 3 reps × 2–3 样本**（流程文档要求 3 reps），才能把开关效应和采样波动分开。

## 四、剩余开关（8 个）

`passageHead`、`progressBoard`、`requirementTargets`、`modelNext`、`payloadStateNarrative`、`payloadBackfill`、`extractDelta`、`requirementBoard`

- `passageHead`/`requirementBoard`：replay 未实现，无法用当前 harness 测。
- `progressBoard`：7 样本 0 差异，但 round1 记录 −753B，证据冲突。
- `requirementTargets`：只影响无路径请求，样本里没有。
- 4 个提取侧开关：见上，需 3 reps。
