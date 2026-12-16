# A/C 改造 + AC/BD 的 AB 测试结果

日期：2026-12-16
方法：7 样本（c30d / lognoisy / long40 / constraint / feature / refactor / bugfix），同一压缩前上下文 + 同一份模型答案；单变量翻转；按段落统计。

## 一、A/C 改造内容（已完成，未提交）

### A 类：默认开 + 删开关（3 个）
| 开关 | 改动 |
|---|---|
| `passageCompactLabels` | 删 schema + 映射；engine.js 传 `compactLabels: true` |
| `passageCompactNotes` | 删 schema + 映射；engine.js 传 `compactNotes: true` |
| `evidenceIndexCompact` | 删 schema + 映射；engine.js 传 `indexCompact: true` |

渲染层 `lib/passage.js` 的内部参数保留（默认关闭分支仍供单元测试），只删对外的用户开关。

### C 类：彻底删除（1 个）
| 对象 | 改动 |
|---|---|
| `closureRule` 开关 | 删 schema、映射、engine 传参 |
| `CLOSURE_RULE` 导出 | 从 `lib/closure-rule.js` 删除 |
| `renderPassage({rules})` | 删 `rulesText` 参数与渲染 |
| 相关测试 | 删 1 个测试（470 → 469） |

保留 `NUDGE_AFTER` / `nudgeText`（另一套已实测有效机制：E4 T3 6/6 vs 3/6，11/12 vs 4/12）。

### 测试
`npm test`：469 项，465 通过，4 失败——这 4 个（path helpers / index 相关）在**纯净 1.2.1 基线同样失败**（`/tmp` 路径下 workspace root 判定问题），与本次改动无关。

## 二、AC 的 AB 结果（7/7 有收益）

对照：旧出厂行为（三开关都关） vs 新行为（三开关恒开）。

| 样本 | 旧（关） | 新（开） | 节省 | 比例 |
|---|---:|---:|---:|---:|
| c30d | 3,729 | 3,436 | **−293** | −7.9% |
| lognoisy | 7,175 | 6,969 | **−206** | −2.9% |
| long40 | 9,991 | 9,915 | **−76** | −0.8% |
| constraint | 10,354 | 10,210 | **−144** | −1.4% |
| feature | 10,410 | 10,277 | **−133** | −1.3% |
| refactor | 7,082 | 6,897 | **−185** | −2.6% |
| bugfix | 5,621 | 5,406 | **−215** | −3.8% |

**内容核对（c30d diff）**：差异仅 5 处——`Latest request`→`Latest`、需求段标签、`Ledger (current)`→`Current ledger`、归档措辞缩短（计数/journal 指针保留）、索引长摘要+terms 密文→截短+回查号。**无信息丢失，回查号全部保留。**
→ **判定：真实收益，7/7 成立。**

## 三、B 类开关的 AB 结果（逐样本 Δ 字符）

基线 = 当前 A5 配置。正数 = 关掉/改动后变大（即该设置省下的字符）。

| 设置 | c30d | lognoisy | long40 | constraint | feature | refactor | bugfix | 省的是哪段 | 判断 |
|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `passageLatestDedupe=ON` | −42 | −286 | −161 | −174 | −174 | −286 | −86 | latest 段（与需求完全重复） | **真收益**：文本已在需求列表，不丢信息 |
| `ledgerScope=ON`（当前 profile 已开） | 3,969 | 2,360 | 969 | 1,525 | 618 | 3,122 | 1,517 | ledger 段（46 条旧任务事实） | **大收益但隐藏旧事实**：与当前请求无关，可回查 |
| `evidenceIndexHardRows=2` | 179 | 129 | 170 | 213 | 130 | 134 | 131 | evidence 段（4 条回查入口） | **丢回查入口**：不是纯收益 |
| `payloadWorkingsetFiles=3` | 435 | 0 | 251 | 531 | 494 | 0 | 1,144 | workingset（第 4-6 个文件路径） | **丢文件面**：路径是有效信息 |
| `errorPinActionable=ON` | 225 | 0 | 0 | 225 | 0 | 0 | 0 | unresolved（无地址错误） | **条件收益**：仅 2/7 样本有效 |
| `checkSummary=ON` | 0 | 70 | 0 | 11 | 50 | 69 | 57 | checks（首行→pass/fail 计数） | **真收益**：信息更可判断且更短 |
| `openCategories=ON` | 0 | 0 | 0 | −331 | 0 | 0 | 0 | open 段（类别前缀） | **负收益**：开则多 331 字符 |
| `docStructure=ON` | 0 | 0 | 0 | −500 | 0 | 0 | 0 | workingset（文档大纲） | **负收益**：开则多 500 字符 |
| `omittedTopics=ON` | −79 | −67 | −75 | −75 | −66 | −77 | −47 | ledger（主题词） | **负收益**（体积）：透明度开关 |

## 四、D 类开关：本 harness 测不出，需真实调模型

| 开关 | 实测 | 原因 |
|---|---|---|
| `progressBoard` | 0 差异 × 7 | 这些样本无 plan 内容；round1 曾有 −753B |
| `requirementTargets` | 0 差异 × 7 | 只影响"无路径请求"，样本里没有 |
| `modelNext` | 0 差异 × 7 | **作用于提取提示词**，固定缓存答案不生效 |
| `payloadStateNarrative` | 0 差异 × 7 | 同上（提取侧） |
| `payloadBackfill` | 0 差异 × 7 | 同上（提取侧） |
| `extractDelta` | 0 差异 × 7 | 同上（提取侧，省的是 API 输出 token 而非检查点字符） |
| `passageHead` | replay 抛错 | harness 未实现 |
| `requirementBoard` | replay 抛错 | harness 未实现 |

## 五、结论

1. **AC 已完成且 7/7 有真实收益（−76~−293 字符），无信息丢失。**
2. **B 类里有 2 个是真收益**：`passageLatestDedupe`（不丢信息）、`checkSummary`（更短且更可判断）。
3. **B 类里有 3 个是"拿信息换体积"**：`ledgerScope`、`evidenceIndexHardRows`、`payloadWorkingsetFiles`。
4. **B 类里有 3 个是负收益（开更费字符）**：`openCategories`、`docStructure`、`omittedTopics`——它们不是降噪开关。
5. **D 类 4 个提取侧开关测不出**，删或留都必须先做真实 API 对照，不能用 0 差异当"无效"。
