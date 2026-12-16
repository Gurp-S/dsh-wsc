# LLM judge：A5 检查点的续作有用性评分

日期：2026-12-16
评审者：LLM（逐份通读 A5 检查点全文后打分，非脚本代理）
评分制：每个维度 0–5 分，总分 25

## 五个维度

- **D1** 可以立马知道当前在做什么
- **D2** 可以立马知道接下来要做什么
- **D3** 几个步骤后能像没压缩前一样继续工作
- **D4** 能理解当前所有必须知道的条件、约束、边界
- **D5** 能减少自己乱跑乱探索

## 评分表

| 样本 | D1 | D2 | D3 | D4 | D5 | 总分 | 一句话 |
|---|---:|---:|---:|---:|---:|---:|---|
| c30d | 5 | 5 | 4 | 4 | 4 | **22** | 收尾任务清晰，Next=None 明确 |
| lognoisy | 5 | 5 | 5 | 4 | 4 | **23** | 编辑完成待测试，接手即可续 |
| long40 | 4 | 5 | 4 | 3 | 3 | **19** | 超长会话，早期约束被折叠归档 |
| bugfix | 3 | 2 | 3 | 4 | 3 | **15** | Latest/Next/Open 三处状态互相矛盾 |
| constraint | 5 | 5 | 4 | 5 | 4 | **23** | BLUEBIRD 关键约束完整保留 |
| feature | 5 | 5 | 4 | 4 | 3 | **21** | 未清的测试失败需先处理 |
| refactor | 5 | 5 | 5 | 4 | 4 | **23** | ledger 正好覆盖"不读文件"要答的 5 问 |

平均 **20.9/25**。

## 逐样本依据

### c30d — 22/25
- D1=5：Latest(u10)="用 WSC 进行一次上下文压缩"，state req#10 Done 同向印证。
- D2=5：Next="None (latest request asks for no action)"，无歧义。
- D3=4：ledger 有 Decision（请求级段落加 scope:'request'）+ 多个 read_evidence #号；但工作集三个文件全 `body omitted`，续作要靠 read # 重读。
- D4=4：req#5 "不要进行读取修改" 等约束在逐字需求里；req#2 错误日志被截成预览，细节靠 `read_history #7714`。
- D5=4：有 read #2575/2592/2615 与 evidence #9431 等地址，但"74 further sources archived"，探索面收窄。

### lognoisy — 23/25
- D1=5：Latest(u10) 是完整可执行任务（跑 noise.js 233 → 大小写不敏感解析 → 加测试 → npm test）。
- D2=5：Next="Run npm test and report whether the new case-insensitive parse test passes"。
- D3=5：Open 明确"编辑已就位但测试未跑"，工作集有 parse.js 的 edited delta，ledger 有具体断言（`warn→WARN`、`warning depth sensor drift→null`）——接手直接跑测试即可。
- D4=4：10 条需求逐字完整；README 默认 2000 等约束在 ledger。
- D5=4：read #24/33/37 与 evidence #931 齐全；19 sources archived。

### long40 — 19/25
- D1=4：Latest 明确（--dry-run），但 state 只列 req#37/38 Done，当前焦点主要靠 Latest。
- D2=5：Next 三条具体（parseArgs 加 dryRun / 更新所有 deepEqual+README / 跑测试）。
- D3=4：ledger 详细（parseArgs 默认值、main 分支、需改每个 deepEqual 断言）；但工作集 3 文件全 read-only、全 body omitted，12 older archived。
- D4=3：**39 条需求逐字很长，Open/Unknown 里大量 "Not tracked: req#1…req#5 / 31 further requests not listed (state row cap)"**——早期约束（TAX_RATE、排序、CSV 优先级等）被折叠进归档，正是 constraint 类风险。
- D5=3：40 轮积累的探索路径大量丢失，工作集只剩 3 个只读文件。

### bugfix — 15/25
- D1=3：**Latest(u9)="Run node src/cli.js --csv and paste output"，但 state 写 req#14 Done（已跑 --csv 并报告）**——当前到底要做什么含糊。
- D2=2：Next="Run npm test and report pass/fail"，与 Latest(--csv) 矛盾；Open 又说"req#9 待办需要 fresh npm test"——**Latest / Next / Open 三处指向不同动作**。
- D3=3：ledger 仅一条 EPERM 上下文，工作集有 delta，但状态互相打架使续作方向不稳。
- D4=4：14 条需求逐字完整，约束清楚，这是本样本最强项。
- D5=3：evidence 仅 2 条，18 sources archived。

### constraint — 23/25
- D1=5：Latest(u22) 完整（formatCents 复用 centsToAmount，输出不变，跑 npm test）。
- D2=5：Next 具体（定义 helper、委派、跑测试并直接测 node 文件）。
- D3=4：ledger 极丰富（formatCents(-350)='-$3.50' 等 Decision、模块行为、断言）；但工作集 CHANGELOG 带完整正文，**Checks 显示 check#1022 为 0 pass/3 fail**，有未清失败。
- D4=5：**req#1"Add ## Compatibility containing BLUEBIRD；from now on every change must preserve that word"完整留在逐字需求首位**——这是 constraint 场景的核心约束，保住了。
- D5=4：read #31/47/51 与 evidence #1117 等齐全。

### feature — 21/25
- D1=5：Latest(u22) 完整明确。
- D2=5：Next 具体（读 format.js、加 centsToAmount、改写 formatCents、跑测试）。
- D3=4：ledger 丰富（formatCents=formatAmount(cents/100)、toCsv 规则等）；但**有 Unresolved error（tests\format.test.mjs ✖）且 Check#1263 之前的 check#27 为 0 pass/3 fail**，续作要先厘清失败状态。
- D4=4：15 条需求逐字保留；15 earlier done 被 state row cap 省略。
- D5=3：evidence 2 条 + 22 archived，工作集三个文件是长绝对路径。

### refactor — 23/25
- D1=5：Latest(u18) 是"不读文件不跑命令回答 5 个问题"（虽 truncated，5 问开头可见）。
- D2=5：Next="None"，state req#18 Done（answered in place）。
- D3=5：**ledger 正好覆盖 Latest 的 5 问**——TAX_RATE=0.07、REPORT_LIMIT 环境变量、taxedRows 模块、exportCsv 拒绝负数、refactor 后新增的 options.js/csv.js/rows.js。为这个"不读文件"任务量身准备，D3 满分。
- D4=4：18 条需求逐字保留；12 earlier omitted。
- D5=4：evidence #1772/#1792 齐全；46 archived 但对本任务无碍。

## 跨样本发现（judge 视角）

1. **最高分场景**：任务是"查询/收尾/编辑待测试"且 ledger 与目标对齐时（lognoisy/refactor/constraint），D1/D2 几乎满分。检查点把 Next 和 Unresolved 写清楚时，续作成本最低。
2. **最低分场景**：bugfix 15/25，根因不是噪音，而是 **Latest / Current state / Next / Open 四处的任务状态互相矛盾**——压缩把"已完成"和"待办"混在了一起。这是模型侧归责问题，不是降噪规则能修的（硬边界：不把模型侧归类错误写成引擎逻辑）。
3. **长会话的固有损失**：long40 39 条需求、31 条被 state row cap 折叠，早期约束只能靠 journal 回查——D4/D5 掉分。这符合流程文档已记录的"stateRows=6 上限"固定事实，不在降噪指标内。
4. **失败状态未清**：constraint/feature 都带 check#27 的 0 pass/3 fail（早于最近 check），如同伴未清理的失败，会干扰续作判断。这是可改进点，但属状态呈现问题。
5. **总评**：平均 20.9/25。检查点作为"全量背景交接"是合格的；失分集中在(2)(3)两类——状态一致性（模型侧）和长会话约束折叠（stateRows 上限），都不是 A5 降噪规则能解决的。
