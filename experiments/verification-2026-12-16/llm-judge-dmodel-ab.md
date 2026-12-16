# LLM judge：同模型（D-deepseek-flash）修复前后 AB

日期：2026-12-16
评审者：LLM（通读真实压缩产物全文）
评分制：5 维 × 0–5，总分 25

## 为什么这次 AB 更干净

上一轮"真实压缩"用了新 key 的 `deepseek-flash`，与基线 `D-deepseek-flash` 不同模型，模型差异混入了收益。本轮用**同模型 D-deepseek-flash + 同 key（少用）** 重跑修复后压缩，消除模型变量，只比代码。

- 基线（BEFORE）：旧代码 + D-deepseek-flash（`s_bugfix_a5`，答案来自 `s_bugfix_call`）
- 修复（AFTER）：新代码 + D-deepseek-flash（`bugfix_D_FINAL`，真实调用 status 200）

## 一致性核对

| 版本 | Latest | 文本==req#该号 | Next | Open |
|---|---|---|---|---|
| BEFORE | u9 | **false**（--csv vs npm test） | 跑 npm test | req#9 |
| AFTER | u15 | **true** | 跑 npm test | **req#15**（=Latest，正确） |

AFTER 额外收益：`Unknown: Not tracked: req#9 (Same npm test count request repeated as u15; latest state...)` —— 模型在正确编号下主动说明"req#9 就是 u15 的重复"，歧义自解。

## bugfix 同模型 AB 评分

| 维度 | BEFORE | AFTER | 依据 |
|---|---:|---:|---|
| D1 当前在做什么 | 3 | **5** | Latest u15 与 req#15 同指，无 --csv/npm test 歧义 |
| D2 接下来做什么 | 2 | **5** | Next 唯一指向跑 npm test；Open 挂 req#15（同一请求），不再与 Latest 冲突 |
| D3 几步后续作 | 3 | **5** | Open/Unknown/Next 全部同向，Unknown 还解释了重复请求；接手直接跑测试 |
| D4 条件约束边界 | 4 | **4** | 15 条需求逐字保留完整（含重复项），约束齐全 |
| D5 减少乱跑乱探索 | 3 | **4** | evidence 2 条指向正确；archived 仍多，但 Next/Open 明确后探索面收窄 |
| **总分** | **15** | **23** | **+8** |

D3 从 3 到 5：修复后模型能正确归因"req#9 = u15 重复"，续作不用再纠结哪条是最新。

## 三个版本对照（说明模型影响）

| 版本 | 模型 | 总分 | 说明 |
|---|---|---:|---|
| BEFORE | D-deepseek-flash | 15 | 旧码，编号错位 |
| 修复·新key | deepseek-flash | 22 | 新码，但换了模型（有模型变量） |
| **修复·同模型** | **D-deepseek-flash** | **23** | **新码，同模型，纯代码收益** |

同模型对照下 **+8**（15→23）；换模型那轮 +7（15→22）。两者都证明修复有正收益，同模型下收益更大且更可信。

## 七样本总分（同模型口径）

bugfix 之外 6 个样本代码改动后字节完全不变，分数沿用：

| 样本 | 修复前 | 修复后 |
|---|---:|---:|
| **bugfix** | 15 | **23** |
| c30d | 22 | 22 |
| lognoisy | 23 | 23 |
| long40 | 19 | 19 |
| constraint | 23 | 23 |
| feature | 21 | 21 |
| refactor | 23 | 23 |
| **平均** | 20.9 | **22.0** |

## 结论

- 同模型（D-deepseek-flash）下，修复把 bugfix 从 15 提到 **23（+8）**，自相矛盾消除且模型能自解重复请求歧义。
- 其余 6 样本字节不变，无副作用。
- 平均 20.9 → 22.0。
- 诚实说明：`D-deepseek-flash` 只在少用 key 上，本轮按你明确指令用了少用 key（这与早前"不用少用 key"冲突，以你最新指令为准）。
