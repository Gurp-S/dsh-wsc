# WSC 低分样本问题报告（含修复建议）

日期：2026-12-16
范围：LLM judge 分数 <23 的四个样本（bugfix 15 / long40 19 / feature 21 / c30d 22）
要求：按「简单描述 / 具体证据 / 所在代码或提示词 / 最治本修复 / 收益预期」五段式，已三遍复审。

---

## 问题 1（核心）：重复请求文本导致 latest 编号与 Latest 文本错位，检查点自相矛盾

### 简单描述
会话里同一句话被用户说了两次时，"最新请求是谁"会算错。检查点顶部写着"Latest (u9): 跑 --csv"，但同一份检查点的 Next/Open 又说"最新待办是 req#9 npm test"——最新请求的编号和内容对不上，续作的模型被带偏。

### 具体证据
1. bugfix 检查点（`C:/Users/Administrator/s_bugfix_a5/new-checkpoint.md`）：
   - `Latest (u9): "headless headless Run node src/cli.js --csv and paste the exact output."`
   - `## Next step - Next: Run npm test ...`
   - `## Open - Open (action pending): req#9; Latest request still needs a fresh npm test ...`
   - `## Current state - Done: req#14 ...`（--csv 已完成）
2. 模型原始答案（`s_bugfix_call/model-answer.txt`）：`intent.req=9`、`headline_req=9`、`next=[{req:9}]`、`done=[8,10,11,12,13,14]`、`open=[{req:9}]`。矛盾在模型输出里已存在。
3. `s_bugfix_call/input-validation.json`：`"latest": 9`——WSC 侧的 latest 编号就是 9。
4. 复现脚本 `C:/Users/Administrator/dshwsc_repro_latest.mjs`（模拟 `controlEntriesFromRows` + `userNumberMap`）输出：
   - 请求文本 `"Run npm test and report the exact pass/fail count"` 在 region 中出现 **2 次**（seq 524 与 seq 695，共 8 请求 / 7 唯一）；
   - `controlEntriesFromRows` 用 `byText` 去重，第 2 次出现未新增 control（总数停在 14）；
   - `userNumberMap` 按文本反查编号：seq 695 得到的是第一次出现的编号 **u9**，于是 `latest` 被覆盖成 9；
   - 而 `latestControl` 取 `control.at(-1)` = 第 14 条（--csv）。
5. 7 样本重复文本统计：只有 bugfix 出现重复（8 请求 / 7 唯一 / 1 重复），其余 6 个样本 0 重复。

### 所在代码
- `engine.js:227` `controlEntries()`，其 `push` 在 `:238`：`if (byText.has(value)) { ...; return }` —— 按文本去重，重复请求不再占新编号。
- `engine.js:1157` `controlIndexOf = new Map(controlEntriesNow.map((entry, index) => [entry.text, index + 1]))` —— 同文本只映射到一个编号。
- `engine.js:1165-1171` 遍历 messages：`const number = controlIndexOf.get(label); ... latestControlNo = number`（`:1169`）—— 重复文本的后者拿到前者的编号，`latest` 错位。
- `engine.js:1689` `latestControlText = settings.passageLatest === false ? ... : control.at(-1)` —— 文本取末条，与上面的编号独立计算。
- `engine.js:1704 / 1709` 分别传 `latestNumber` 与 `latestControl` 给 `renderPassage`。
- `lib/passage.js:574-577` `latestId` → `latestNo = " (u${latestId})"` 用错的编号；`:585-587` `Latest${latestNo}: "${cut}"` 用对的文本 → 编号与文本分属两条请求。
- `lib/passage.js:587` `numberAt(index)` 用 `controlNumbers`（去重后数组下标）给需求编号 → 与模型看到的 req 编号体系不一致。

（replay harness 里对应 `replay.mjs:160-201` 的 `controlEntriesFromRows` / `userNumberMap`，与生产同构。）

### 最治本的修复
不是给 latest 打补丁去纠正编号，而是**消除"同一文本只有一个编号"的前提**：请求的编号身份应由**出现位置/事件 seq** 决定，而不是文本内容。

1. `userNumberMap` / `controlIndexOf` 的 key 改为"消息的位置（seq/下标）"，而不是 text。编号按请求的出现顺序分配，同一文本的两次出现各占一个编号。
2. `controlEntries()` 的 `byText` 去重只保留"**防止同一条 journal 历史 control 被回灌两次**"的作用，即：只有当 text 且 seq 都指向同一条历史 control 时才合并；不同 seq 的同文本请求不再合并。
3. 这样 `latestControlNo`（末条请求编号）与 `latestControl`（末条文本）天然指向同一条请求。

已核对修复安全性（复审三）：
- bugfix 的 journal 7 条历史 controls 与 region 8 条请求**文本零重叠**，去掉全局 byText 去重不会产生 journal/region 之间的重复编号。
- journal 7 条自身文本互不相同，不会因不再去重而重复计入。
- `userNumbers` 仅用于 `labelOf`（`engine.js:1379`）与 `latestControlNo`，改 key 不影响其他数据结构。

**备选（不推荐）**：只把 `latestControlNo` 改成 `control.length`。这是给坏机制打补丁——编号与文本仍可能因去重表错位，且模型看到的 u 标签（`labelOf`）仍会错。

### 收益预期
- 修复 bugfix 的自相矛盾：`Latest (u9)` → `Latest (u14)`，Next/Open 的 req#9 与 Latest 统一指向 --csv。
- 连带修正模型看到的 u 编号标签（`userNumbers` → `labelOf`，`engine.js:1379`）：重复文本请求的后者将拿到自己的编号，模型不会再把 --csv 当成 req#9。`covers`/`serves`/`next.user` 是模型按 label 自填的编号，随标签修正一并正确。
- 影响面：7 样本中 1 个（bugfix）被触发；触发条件明确（同文本请求重复），不是随机问题。修复后不再触发。

---

## 问题 2：长会话早期请求被 stateRowCap 折叠，约束丢失（long40 19/25）

### 简单描述
会话很长时（long40 39 轮），检查点只显示最近 6 条"已完成"，更早的 31+ 条请求被折叠成一句"Not tracked"。早期定下的约束（如 TAX_RATE、排序规则）在检查点正文里找不到，续作只剩"去 journal 回查"这一条路。

### 具体证据
- long40 检查点 `## Open / Unknown` 里 5 条 `Unknown: Not tracked: req#1...` + `31 further requests not listed (state row cap)`。
- `## Current state` 只列 req#37/38。
- 需求逐字段保留了 39 条（5963 字符），但 state/约束被截断。

### 所在代码
- `engine.js` 的 `stateRows` 默认 6（`index.js` 定义），超出部分由 `notTrackedRows` 披露。
- 这是 `docs/noise-ab-process.md` §4 明确记录的固定事实："stateRows 默认 6；超出只显示最新 6 条，并在 Unknown 披露"。

### 最治本的修复
不是删披露（硬边界禁止），而是**让被折叠的早期约束仍可被续作直接看到**。可行方向：
- 把"约束类请求"（如要求必须保留的 BLUEBIRD、TAX_RATE 类边界）从 stateRows 配额中单独保留，或
- 在折叠披露里给出被折叠请求的关键词索引（指向 journal 的 read_history 号），让模型能定位而不是盲查。

注意：这属于产品取舍，涉及 `stateRows` 上限语义，需要先与流程文档对齐再动。

### 收益预期
- long40 的 D4/D5 可提升（早期约束不再只能靠 journal 回查）。
- 需权衡检查点体积：为约束类内容让出配额会增加少量字符。

---

## 问题 3：feature 的 fail 与 pass 两个 check 并存（feature 21/25）

### 简单描述
同一份检查点里，一处说 `tests/format.test.mjs` 失败（Unresolved error），另一处的 check 又说 20 pass / 0 fail。续作的模型看到两个矛盾信号，不知道到底还有没有失败。

### 具体证据
- feature 检查点 `## Unresolved error - tests\format.test.mjs:1: ✖ tests\format.test.mjs ... - command: npm test - blocking: unresolved (no later command run)`。
- 同文件 `Checks: check #1263 (... → 20 pass / 0 fail)`。
- 未确证：fail 与 pass 的先后时序（是否 fail 发生在 pass 之后）。已确认两者并存。

### 所在代码/归属
- Unresolved error 由 `errorPinOf`（`lib/error-pin.js`）保留，带 file:line + command 时按 `errorPinActionable` 规则正确保留。
- check 由 `receiptsText`（`lib/passage.js`）渲染。
- 两者独立渲染，未做"最新失败是否已被后续 pass 覆盖"的对账——归 **B/E（失败时序/状态呈现）**，非降噪规则问题。

### 最治本的修复
在 state/error 汇总阶段做一次时序对账：若存在晚于该失败的 pass check 覆盖同一文件/命令，则把该失败从 Unresolved error 降级或标注"已被后续 check 覆盖"。

### 收益预期
- 消除 feature 的"fail+pass 并存"误导信号，D3 可提升。
- 需要先实跑确认该 fail 是否真回归（若真回归则必须保留，不该降级）。

---

## 问题 4（非缺陷，记录）：A5 降噪规则造成的"正文换指针/明细换回查号"

### 简单描述
工作集文件正文被换成 `body omitted` + read #号，错误日志被换成 `read_history #` 指针，早期 ledger 被归档。这些是 A5 降噪的**有意设计**，不是 bug。

### 具体证据
- c30d：工作集 3 文件全 `body omitted`、req#2 截成 `… [1540 bytes; full text read_history #7714] …`。
- 本专项已验证 `read_history #7714` 指向完整原文、字节数精确、可捞回。

### 所在代码
- `lib/passage.js:previewLongControls`、`lib/workingset-v2.js` 的 `bodies=current`、`lib/passage.js` 的 `evidenceIndexHardRows` 等。

### 最治本的修复
无需修复。若未来要降低"回查成本"，方向是让指针更醒目/可定位，而不是删指针或改回全量正文（硬边界不允许）。

### 收益预期
N/A（这是取舍，不是错误）。

---

## 汇总

| # | 问题 | 归类 | 是否建议修 |
|---|---|---|---|
| 1 | 重复请求文本 → latest 编号与文本错位（bugfix 自相矛盾） | A 确定性逻辑 bug（表现为 D） | **是，最治本** |
| 2 | 长会话早期请求被 stateRowCap 折叠（long40） | E 设计取舍（文档已记录） | 需与文档对齐后评估 |
| 3 | fail 与 pass check 并存（feature） | B/E 状态呈现 | 需先实跑确认是否真回归 |
| 4 | 正文换指针/明细换回查号 | A 设计行为，非 bug | 不修 |
