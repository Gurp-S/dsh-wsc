# 1.2.3 发布说明：本轮全部变化与收益

日期：2026-12-16
覆盖：1.2.1（DSH 会话里的 A1–A5 降噪）→ 1.2.2（编号修复）→ 1.2.3（开关整合 + 环境事实禁令）

## 一、1.2.1（已在 DSH 会话完成并发布）：A1–A5 五轮降噪

五项结构性降噪，全部以 opt-in 实现，默认保持旧行为：

| 项 | 内容 |
|---|---|
| 1 | 200 字符硬切取消，omitted 请求各自成行；state row cap 显式披露被省略的 req |
| 2 | Progress 零增量重复移除（−753 B） |
| 3 | 自指 Next/Open（“调用 compact_context”）移除，改由模型判定 |
| 4 | answered-in-place 归入 done，解析器不再按 why 前缀改写状态 |
| 5 | 状态 ID 全覆盖：每条请求都有归属（done/open/omitted/披露行） |

**收益（c30d，同一上下文）**：8,857 → 3,436 字符（**−61.2%**）；10,546 → 4,440 字节（−57.9%）；噪音字符 3,930 → 578（**−85.3%**），噪音/有效 0.80 → 0.56。

## 二、1.2.2：重复请求的编号错位修复

**Bug**：用户重复同一句话时，第二次请求被并入第一次的 control，导致 `latestControlNo` 指向第一条、`latestControlText` 指向最后一条，检查点自相矛盾（Latest 显示 A、Next/Open 引用 B）。

**修复**：请求身份由“文本”改为“seq”。
- `engine.js`：`controlEntries` 加 `bySeq`；编号用 `controlIndexBySeq`（seq 优先、text 兜底）
- `lib/passage.js`：有 `controlNumbers` 时保留每个位置 1:1，不再对 control 做文本去重
- 新增测试 1 项

**收益（同模型 D-deepseek-flash、真实压缩、同一上下文）**：bugfix 样本 LLM judge **15 → 23（+8）**；其余 6 样本字节完全相同。

## 三、1.2.3（本次）：开关整合 + 环境事实禁令

### 3.1 有收益 → 默认开 + 删开关（9 个）

| 开关 | 固定值 | 依据（7 样本） |
|---|---|---|
| `passageCompactLabels` | on | −28 × 7 |
| `passageCompactNotes` | on | −52 × 7 |
| `evidenceIndexCompact` | on | −34~−213 × 7 |
| `passageLatestDedupe` | on | −42~−286 × 7（文本已在需求列表） |
| `checkSummary` | on | −11~−70 × 5 |
| `ledgerScope` | on | −618~−3969 × 7 |
| `errorPinActionable` | on | −225 × 2（有未解决错误时） |
| `evidenceIndexHardRows` | 2 | −129~−213 × 7 |
| `payloadWorkingsetFiles` | 3 | −114~−1144 × 5 |

### 3.2 无收益（开更费字符）→ 删功能代码（3 个）

| 对象 | 删除内容 |
|---|---|
| `openCategories` | schema/映射、`categorizeState` 调用、`lib/state-categories.js` 及其测试 |
| `docStructure` | schema/映射、workingset v1/v2 分支、其测试 |
| `omittedTopics` | schema/映射、`omittedTopicCounts`/`topicText` 及渲染分支 |

### 3.3 纯增开销 → 删代码（1 个）

`closureRule`：删 `CLOSURE_RULE` 导出、`renderPassage({rules})` 参数、schema/映射、测试。保留 `NUDGE_AFTER`/`nudgeText`（E4 T3 6/6 vs 3/6）。

### 3.4 提取提示词禁令（模型侧）

新增一条规则：不记录“工具/插件已注册”、不记录运行模式（`mode=active`）——下一轮从工具表与运行时即可得知，写下来只会变成过期声明。

### 3.5 过程计数

`11 older versions folded` → `older versions folded`（保留“有旧版本被折叠、源在 journal”）。

### 收益

**默认收窄（7 样本 vs 1.2.2 的 A5）**：

| 样本 | 1.2.2 | 1.2.3 | 变化 |
|---|---:|---:|---:|
| c30d | 3,436 | 3,394 | −42 |
| lognoisy | 6,969 | 6,683 | −286 |
| long40 | 9,915 | 9,754 | −161 |
| constraint | 10,210 | 9,205 | **−1,005** |
| feature | 10,277 | 10,103 | −174 |
| refactor | 6,897 | 6,611 | −286 |
| bugfix | 5,406 | 5,320 | −86 |

**环境事实禁令（真实调用，叠加在 1.2.3 默认之上）**：c30d 3,394 → **2,634（−760，−22.4%）**；feature 10,103 → 9,913 / 9,472（两次 reps）。

**从今天最早（B 基线）到当前**：c30d 8,857 → 2,634 字符（**−70.3%**）。

## 四、未做（证据不足，明确保留）

- 4 个提取侧开关（`modelNext`、`payloadStateNarrative`、`payloadBackfill`、`extractDelta`）：1 rep 下两样本符号相反，属模型采样波动，需 3 reps × 2–3 样本才能判定。
- `progressBoard`（7 样本 0 差异，但 round1 记录 −753B，证据冲突）、`requirementTargets`（样本无无路径请求）、`passageHead`/`requirementBoard`（replay 未实现）。

## 五、兼容性

- 旧 profile 里的已删键（`omittedTopics: true` 等）**不会报错**：`Config` 是 `z.object`，未知键按 strip 丢弃；这些键从此不再生效。
- 前端 Settings 页只暴露 `mode` / `warn` / `force` / `effort` / `effectiveWindow` / `verify` 六项，均未改动，UI 不受影响。
- 测试：458 项，454 通过；4 项失败在纯净 1.2.1 基线同样失败（`/tmp` 路径下 workspace root 判定），与本次无关。

## 六、手动压缩跳到原生：根因与修复

**根因（两条）**：
1. `summarize()` 在 `mode !== 'active'` 时直接 `super.summarize()`（原生摘要器）。运行 profile 里 `mode: off`，所以手动 `/compact` 产出的是原生风格检查点。
2. WSC 引擎继承 `BasicCompactionEngine` 的 `compactNow`（`/compact` 走的就是它），没有覆写：既不走 `summarize` 的 WSC 分支跳转，也不写状态条。

**修复**：覆写 `compactNow`，标记 `manual`；`summarize()` 对 manual 请求即使 `mode !== 'active'` 也走 WSC 路径；手动压缩同样写 running/done/cancelled 状态条（`manual: true`）。

**配置提示**：`mode: off` 关闭的是自动压缩（`#maybeCompact` 早退）；手动请求现在不受影响。若要恢复自动压缩，把 profile 的 `mode` 改回 `active`。
