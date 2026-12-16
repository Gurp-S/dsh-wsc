# ADR：是否把 A 系列 opt-in 规则推进默认值

- 状态：**已被 1.2.3 取代（2026-12-16 晚）**——见文末「1.2.3 的修订」
- 日期：2026-12-16
- 证据：`docs/verification-2026-12-16.md` 的 7 样本同上下文对照

## 上下文

A1–A5 引入的降噪规则全部以 opt-in 实现，默认值保持旧行为。流程 `docs/noise-ab-process.md` Step 7 要求多样本确认后才能推进默认。本 ADR 用 7 个不同任务类型的会话样本，评估三条候选规则。

## 决策

**三条规则都不推进默认值**，全部维持 opt-in。理由如下（每条按"收益证据 / 风险 / 结论"）。

### 1. `passageLatestDedupe` — 不推进

- 收益证据：7 样本中只有 c30d 的 Latest 文本与 req#10 完全重复（历史测得 −42 字符/−80 字节），其余 6 个样本的 Latest 都是独立任务文本，不构成重复。收益命中率 1/7。
- 风险：Latest banner 同时承担 salience（提示当前任务）作用。隐藏它会让"最新请求在需求列表里已存在"的场景少一条显眼提示，属于产品取舍而非纯机械降噪。
- 结论：收益面太窄且触及 salience，保持显式 opt-in，由使用者按需开启。

### 2. `errorPinActionable` — 不推进（证据不足）

- 收益证据：该规则只过滤"既无 command 又无 file:line"的失败。7 样本中唯一带 Unresolved error 的 feature 样本，其失败是 `tests\format.test.mjs:1` + `command: npm test`——带地址，被规则**正确保留**为有效信息。样本里没有"无地址失败"被过滤的实例，收益 0/7。
- 风险：把"无地址错误"判为不可操作是结构性判断，但样本不足以排除误删真实失败的可能（例如只有摘要没有 file:line 的编译错误）。流程硬边界要求"不把模型侧归类错误写成引擎逻辑"。
- 结论：机制合理但样本不足以支撑改默认。保持 opt-in，等待出现"无地址错误"的样本再评估。

### 3. `evidenceIndexHardRows` — 不推进

- 收益证据：A5 全开时 7 样本索引都压到 2 条，收益已计入 A5 对照。
- 风险：`evidenceIndexHardRows` 是在过滤 value 行后做绝对切片，可能删掉整个 kind 的回查入口。`docs/noise-ab-process.md` §4 已明确标注"需作为 opt-in 使用"，删除可回查指针违反流程硬边界。
- 结论：维持 opt-in，不改默认。

## 后果

- 1.2.1 及后续版本继续保持"新规则默认关闭、profile 里按需启用"，不引入默认值变更，避免影响未启用这些选项的用户。
- 本次 7 样本构成 Step 7 所要求的"多样本确认"的一部分，但结论是"证据支持收益存在、不足以支持改默认"——这仍是有价值的产出：它确认了 opt-in 策略的正确性。
- 若将来要重审，需要补充：出现 `passageLatestDedupe` 重复的多样本、出现无地址错误的样本、以及 `evidenceIndexHardRows` 删除 kind 后对续作无负面影响的证据。

## 备选方案（已否决）

- 全部推进默认：否决。收益命中率低（1/7、0/7），且两条触及硬边界（salience / 回查指针）。
- 只推进 `errorPinActionable`：否决。样本里没有它生效的实例，无法证明收益，且有误删风险。


## 1.2.3 的修订（2026-12-16 晚）

本 ADR 的“不推进默认”结论被后续决策取代。1.2.3 把开关整合为固定行为：

- 有收益 → 默认开并删开关：`passageCompactLabels`、`passageCompactNotes`、`evidenceIndexCompact`、`passageLatestDedupe`、`checkSummary`、`ledgerScope`、`errorPinActionable`、`evidenceIndexHardRows`(=2)、`payloadWorkingsetFiles`(=3)。
- 无收益（开更费字符）→ 删功能代码：`openCategories`、`docStructure`、`omittedTopics`。
- 纯增开销 → 删代码：`closureRule`（`CLOSURE_RULE`）。
- 提取提示词新增禁令：不记录工具/插件已注册与运行模式（`mode=active`）。

依据：`experiments/verification-2026-12-16/ac-bd-ab-results.md` 与 `abc-d-results.md`。
