# 低分样本专项错误表与归类

日期：2026-12-16
对象：LLM judge 分数 <23 的四个样本（bugfix 15 / long40 19 / feature 21 / c30d 22）
归类体系：
- **A 确定性规则问题**：确定性代码逻辑本身的 bug 或局限
- **B 模型本身问题**：模型能力/判断失误，与提示词和机制无关
- **C 模型问题·WSC 提示词导致**：WSC 给模型的提取提示词措辞/结构诱导模型出错
- **D 模型问题·WSC 机制导致**：WSC 的编号/去重/上下文构造机制让模型拿到错误输入或产出被错配
- **E 流程/呈现问题**：不是错误，是设计取舍或状态呈现造成的失分

证据纪律：只写已在源码/数据中确认的；未确证的候选明确标注，不臆断。

## 一、bugfix（15/25）——重点

### 症状
检查点内部三处互相矛盾：
- `Latest (u9): "Run node src/cli.js --csv and paste the exact output."`
- `## Current state` 把 req#14（run --csv）列为 Done
- `## Next step` / `## Open` 却说 req#9（run npm test，报 pass/fail）待办

Latest 和 Done 指向 --csv（req#14），Next/Open 指向 npm test（req#9）。

### 已确认的证据链
1. 模型原始答案 `model-answer.txt`：`intent.req=9`、`headline_req=9`、`next=[{req:9}]`、`done reqs=[8,10,11,12,13,14]`、`open=[{req:9}]`——矛盾在模型答案里就已存在，不是渲染拼接 bug。
2. replay `input-validation.json`：`"latest": 9`——WSC/replay 侧算出的 "最新请求编号" 就是 9。
3. replay `renderPassage` 调用（`replay.mjs:645` 附近）传入两个**独立来源**：`latestNumber = latest`（=9，来自 `userNumberMap`）、`latestControl = control.at(-1)`（窗口后 control 数组末条 = --csv）。Latest 段显示后者，编号体系用前者。
4. `userNumberMap`（`replay.mjs:195`）用 `byText`（control 文本 → 编号）反查，遍历 messages 取最后一个匹配号作为 `latest`。
5. 跨会话真实请求：重放上下文里 `source.kind===user` 的请求有 8 条（u1–u8，u8=Run npm test）；journal `nosig` 有 13 条历史 control（末条=--csv）；检查点 User requirements 渲染出 14 条。

### 根因归类
**主因：D（模型问题·WSC 机制导致）**，具体到代码是 **A（确定性规则 bug）**：`latest` 编号与 `latestControl` 文本来自两条独立计算路径，没有保证指向同一条请求。在"同一文本的请求重复出现 + journal 历史 control 与本次 region 合并"的情况下，`userNumberMap` 算出的 `latest=9` 与 `control.at(-1)=--csv` 分叉。

**为什么模型会"写出自相矛盾"**（回答重点问题）：
模型没有凭空乱写。它收到了两个互相冲突的确定性信号：
- 提示词/上下文层面：`latest` 相关规则告诉它"最新请求是 u9"，它据此把 next/open/intent 都设为 req#9；
- 编号上下文层面：control 文本列表的末尾是 --csv，且已 Done 列表里有 req#14（--csv 已完成），它忠实记录了"req#14 已做"。

模型把两个信号都当成事实写进同一个 JSON，于是产出"latest=9 待办 + req#14 已完成"的自相矛盾。**模型是 faithfully reporting 一个内部不一致的输入**，属于 D 类（机制导致），不是 B 类（模型能力问题）。

**未确证、需进一步验证的候选**（不臆断）：
- `latest=9` 具体是 `byText` 去重取错号，还是 journal controls 与 region 合并顺序所致——已确认现象（latest=9 而末条 control=--csv），未定位到 `userNumberMap` 内部哪一行的取值错。要确证需在这条会话上单步跑 `userNumberMap`，打印 `controls` 全文与 `numbers` map。
- 这个不一致是 replay harness 特有，还是生产 `engine.js` 同样存在——本次证据全部来自 replay 复现；生产路径的 latest 计算在 `engine.js`，需单独核对才能下结论。

### 其他问题
- **E（呈现）**：journal 只有一条 Context（npm test 的 spawn EPERM），工作集三个文件全 stale，14 条需求逐字很长。信息量本身够，但 Latest/Next 矛盾掩盖了它。

## 二、long40（19/25）

### 症状
D1=4（当前焦点靠 Latest 撑，state 只列 req#37/38）、D4=3（早期约束被折叠）、D5=3（探索路径丢失）。

### 问题与归类
1. **req#1–5 及 31 条更早请求被 state row cap 折叠**为 "Not tracked / omitted"。
   - 归类：**E（设计取舍）**。流程文档 `docs/noise-ab-process.md` §4 明确记录 "stateRows 默认 6，超出只显示最新 6 条并在 Unknown 披露"，且"不在降噪指标里"。TAX_RATE、排序规则等早期约束因此不在检查点正文，需 journal 回查。
2. 工作集 3 个文件全 `body omitted (read-only)`，40 轮积累的探索只留路径和 read #号。
   - 归类：**A（确定性规则的设计行为，非 bug）**。`bodies=current` 按设计只留只读路径，是 A5 降噪的正常结果——这正是"降噪换回查"的取舍，不是错误。
3. 39 条需求逐字全保留（5963 字符），是最大段。
   - 归类：**E（设计取舍）**。逐字保留是 WSC 硬要求（authoritative over workspace），不能删。

### 结论
long40 的失分主要是 **E（设计取舍）+ 长会话固有信息衰减**，没有发现 A/B/C/D 类错误。它提示的是"超长会话下 stateRows=6 是否够"的产品问题，不是本次降噪流程引入的 bug。

## 三、feature（21/25）

### 症状
D5=3（evidence 22 archived、工作集长绝对路径）、D3=4（有未清失败）。

### 问题与归类
1. **Unresolved error：`tests\format.test.mjs:1: ✖ ...` + `command: npm test` + `blocking: unresolved`**，同时 Checks 段显示 check#1263 为 20 pass/0 fail。
   - 归类：**B（模型本身）或 E（状态呈现）**。这条失败带有 file:line 和 command，按 `errorPinActionable` 规则被正确保留（是"真实可定位失败"）。它与较新的 pass check 并存，可能是失败发生在 pass 之后（真实回归），也可能是历史失败未清。**已确认的是检查点同时呈现了 fail 与 pass 两个信号；未确证哪个更新**（answer JSON 的 done reqs 到 #21，没有 req#22 的完成记录，倾向 fail 未清，但未实跑验证）。
2. 工作集三个文件是完整绝对路径（~1400 字符）。
   - 归类：**E（replay 环境特性）**。前面专项已证：生产 `engine.js` 用 session.cwd 设 ROOT、上游 `state.js` 用 `relativePath`，生产环境是相对路径；replay 用 profile dir 作 workspaceRoot 才显示绝对路径。不是生产 bug。
3. 15 earlier done 被 state row cap 省略。
   - 归类：**E（设计取舍）**，同 long40。

### 结论
feature 没有确定的 A/C/D 类错误；唯一的实质问题是"fail 与 pass 并存"的状态呈现，需实跑或看时序确认是否真回归。

## 四、c30d（22/25）

### 症状
D3=4（工作集全 body omitted）、D4=4（req#2 错误日志被截成预览）、D5=4（74 sources archived）。

### 问题与归类
1. req#2 的 1540 字节错误原文被截成 `read_history #7714` 预览。
   - 归类：**A（确定性规则的设计行为，非 bug）**。`previewLongControls` 按字节阈值截断 + 指针，本专项已验证指针指向完整原文、字节数精确、可捞回。是 A5 的核心收益，不是错误。
2. 工作集三个文件全 body omitted。
   - 归类：**A（设计行为）**。`bodies=current` 的正常输出。
3. 84 ledger entries archived + 74 evidence sources archived。
   - 归类：**E（设计取舍）**。归档保留在 journal，可回查，是有意的体积/可回查权衡；同时也是 `stateRows`/`evidenceIndexRows` 上限的结果。

### 结论
c30d 没有错误，22/25 的失分全是 A5 降噪规则的有意取舍（正文换指针、明细换回查号）。它证明"高降噪 + 高可用性"可以并存。

## 五、汇总错误表

| 样本 | 问题 | 归类 | 已确认/未确证 |
|---|---|---|---|
| bugfix | Latest/Done=--csv 与 Next/Open=npm test 矛盾 | **D（WSC 机制导致）+ A（latest 双源不同步）** | 机制已确认；`latest=9` 具体错在 byText 哪一步未确证 |
| bugfix | journal 仅 1 条 Context、工作集全 stale | E（状态呈现） | 已确认 |
| long40 | 31+ 早期请求被 state cap 折叠 | E（设计取舍，文档已记录） | 已确认 |
| long40 | 工作集只读路径、探索丢失 | A（bodies=current 设计行为） | 已确认 |
| feature | fail 与 pass 两个 check 并存 | B 或 E（失败时序未确证） | 并存已确认；是否真回归未确证 |
| feature | 工作集绝对路径 | E（replay 环境特性，生产为相对） | 已确认 |
| c30d | 错误日志截成指针 | A（设计行为，非 bug） | 已确认指针可捞回 |
| c30d | 正文归档、来源号收窄 | E（设计取舍） | 已确认 |

## 六、重点结论：bugfix 自相矛盾的完整因果

1. WSC 的 `userNumberMap` 算出 `latest=9`（数据确认：`input-validation.json`）。
2. 同一渲染调用里，`latestControl` 取自 control 数组末条 = --csv（源码确认：`replay.mjs` 把两者分别传入 `renderPassage`）。
3. 两者指向不同请求 → 检查点 Latest/Done 与 Next/Open 分裂。
4. 模型拿到这个内部不一致的输入，忠实地把两个信号都写进答案：`next/open/intent=req9` + `done` 含 req#14。
5. 所以**模型没有"犯迷糊"**；矛盾是 WSC 确定性侧的两条 latest 计算路径没对齐，再由模型如实转写。归 **D 类（机制导致），根子在 A 类（确定性逻辑 bug）**。

这直接反驳了"降噪规则造成矛盾"的猜测——A5 的所有规则都没参与 latest 计算；矛盾发生在提取/编号层，早于降噪渲染。
