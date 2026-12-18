# 1.2.6 发布说明：检查点压缩、工具融合与工具调用防护

日期：2026-12-18
覆盖：1.2.5 → 1.2.6（提交 `f82f6a2..bed0b4a`）

## 一、改了什么

### 1. 检查点渲染

- **Ledger 分代**（`lib/passage.js`、`engine.js`、`replay.mjs`）：本次压缩新写入的条目渲染全文；更早轮次留在 journal 里的 active 条目不再渲染正文，改渲染 `Past ledger (index; older rounds):` 索引行（标签 ≤32 字，有 `sourceSeq` 时附 `read_history #seq`），上限 30 行（`ledgerPastCap`），其余并一行计数。本次正文与旧索引按归一化文本去重；`ledgerCapBytes=8000` 保留为安全阀。
- **Working set 只留地址**（`lib/workingset-v2.js`、`index.js`）：每个文件只输出 `路径 — read #N · edit #M` 地址行，删除正文、`edited (+a/−b)` diff 与 role 文本；`maxFiles` 3 → 10；`seed` 兼容旧格式并可恢复地址。
- **工作状态上限**（`index.js`、`lib/state.js`）：`stateRows` 默认 6 → 10（上限 24）；超出的 done 在 unknown 中披露被省略的 req。
- **omitted 折叠**（`lib/state.js`）：模型省略的请求折成一行，连续编号压成 `req#a..b`；整行超过 200 字符时退化为只报数量，保证不被行截断。
- **路径段 `?` 校验**（`lib/state.js`、`engine.js`）：检查点路径中在会话里真实出现过的段保留，未出现过的段换成 `?`；路径来源为 tool_call 的 path 参数 + 命令文本中的路径。
- **`payloadWorkingsetBodies` 默认 `current`**（`index.js`）：只读文件保留路径与地址，不携带正文。

### 2. 工具融合

- `read_evidence` 并入 `read_history`（`engine.js`、`lib/passage.js`、`lib/values.js`、`lib/evidence-index.js`）：一个工具支持 `seq` / `query` / `offset` / `limit`；`seq` 指向被折叠（shadowed）的 observation 时一并返回精确字节与 sha256；检查点指针统一为 `read_history #N`。
- `cites` / `serves` 兼容裸标识符（如 `m516` / `u30`），解析时归一为整数，不再因该格式导致整次抽取失败重试（`lib/single.js`）。

### 3. 单轮抽取的失败处理

- `SINGLE_PROMPT`、`NOSIG_EXT`、`NOSIG_EXT_QUOTE`、`REDUCE_PROMPT` 末句统一为 `Output only the JSON object. Do not call any tool and do not write a transcript.`（对齐 DSH 原生的 `do not call any tool`）。
- `hasToolCallShape` 识别 `DSML`、`[tool-call`、`<tool_call`，gap 记为 `tool-call transcript`。
- 非 JSON 重试时附加纠偏句 `The previous reply was not a JSON object. Return only the JSON object; do not call any tool.`（engine 与 `replay.mjs` 同步）。
- 重试后仍是工具调用转录：fail-open，放弃本次压缩，不回退分段抽取（与原生压缩失败时不发布检查点一致）。
- `replay.mjs`：每次尝试单独落盘 `model-answer-attempt-N.txt` / `model-reasoning-attempt-N.txt`，并记录 `reasoningChars`。

## 二、验证

### 1. 测试

`state`、`workingset-v2`、`passage`、`reduce`、`single`、`nosig`、`integration`、`lib`、`checkpoint`、`checkpoint-state`、`workingset` 共 143/143 通过；`single` 新增工具调用形状与提示词断言。按约定只跑最小针对性测试，未跑全量。

### 2. E4 主表 40 局（20 题 × 2 次，真实 API）

| 指标 | 1.2.6 | 1.2.5 | 1.2.3 | DSH 原生（12-04 旧值） | 全历史（12-04 旧值） |
| --- | ---: | ---: | ---: | ---: | ---: |
| 回答正确 | **40/40** | 40/40 | 40/40 | 28/40 | 40/40 |
| 总成本 | ¥1.424 | ¥1.447 | ¥1.394 | ¥0.858 | ¥0.437 |
| 每局成本 | ¥0.036 | ¥0.036 | ¥0.035 | ¥0.021 | ¥0.011 |
| 其中压缩调用 | ¥1.133 | ¥1.247 | ¥1.106 | ¥0.369 | — |
| 压缩输出 | 6,698 token/次（推理 5,634） | 7,569（6,467） | 6,492（5,606） | 约 2.1k | — |
| 续做步数（均值） | 5.38 | 5.22 | 6.40 | 7.8 | 4.0 |
| 检索调用 | 2.05 次/局 | 1.77 | 2.48 | 0 | 0 |
| 步数达 10 步 | 1/40 | 2/40 | 3/40 | 16/40 | 1/40 |
| 续做成本 | ¥0.292 | ¥0.199 | ¥0.288 | — | — |
| 重试/额外调用输出 | 5,081 token（1 局 shape retry） | 22,129 token（3 局 fallback） | 0 | — | — |

按类型（每组 8 局）：1.2.6 全部 8/8（校验码、配置数值、历史决策、数值与格式、文件取值；工具结果另 8 局 8/8），与 1.2.5、1.2.3 一致。1.2.4 只做过 10 局局部复跑（10/10），无完整 40 局数据。

### 3. 同题 A/B 集（每题 2 次，真实 API）

| 集 | 版本 | 通过 | 压缩输出 token/次 | 总成本 |
| --- | --- | ---: | ---: | ---: |
| A（对原生有利） | 1.2.6 | 16/16 | 12,120 | ¥0.942 |
| A | 1.2.5 | 16/16 | 12,807 | ¥0.925 |
| A | 1.2.3 | 16/16 | 10,566 | ¥0.842 |
| B（对两边都不利） | 1.2.6 | 16/16 | 11,584 | ¥0.949 |
| B | 1.2.5 | 15/16 | 14,217 | ¥1.059 |
| B | 1.2.3 | 15/16 | 12,684 | ¥1.046 |

B 集 1.2.5 与 1.2.3 的失败局是 t2-03 第 1 次与 t2-04 第 2 次（分别为模型未写答案、状态行截断）；1.2.6 两集均 16/16。原生摘要与全历史列沿用 2026-12-07 的旧值：A 集原生配置数值 0/8、历史决策 3/8；B 集原生配置数值 0/8、历史决策 1/8。

### 4. 检查点实测（真实 API，模型 `D-deepseek-flash`）

| 会话 | 版本 | 调用 | completion（推理） | 检查点正文 | wrapper 文件 |
| --- | --- | ---: | ---: | ---: | ---: |
| f36（512K+，6 次历史压缩） | 1.2.6 | 1 | 7,947（5,175） | 8,699 字符 | 13,059 字节 |
| f36 | 1.2.6 回退后（rerun6，渲染改动前） | 1 | 10,085（7,607） | 11,018 字符 | 16,262 字节 |
| f36 | 1.2.5 | 2（两轮） | 6,777（5,204）/ 8,817（5,918） | 11,283 / 11,533 字符 | 16,672 字节（第 2 轮） |
| f36 | 1.2.4 | 2（两轮） | 18,647（14,562）/ 14,220（10,564） | 11,367 / 11,378 字符 | — |
| f36 | 1.2.3 | 第 1 轮 1 次；第 2 轮 3 次（两次坏 JSON） | 15,157（11,731）；12,083（9,398）成功 | 11,491 / 11,070 字符 | — |
| f36 | DSH 原生 | 2（两轮） | 8,925（5,854）/ 7,352（4,258） | 6,027 / 6,443 字符（散文、无指针） | — |
| c30d（10 个请求） | 1.2.6 | 1 | 23,468（21,102） | 5,669 字符 | 7,719 字节 |

- f36 离线同答案重放（只换渲染）：检查点 11,018 → 9,287 字符（−15.7%）；ledger 4,009 → 2,536 字符（本次正文 12 行 + 旧索引 30 行 + 1 行计数）；被 byte cap 砍掉的条目 118 → 0；Working set 3 文件 721 字符 → 10 文件 790 字符；omitted 10 行 Not tracked + 1 行 cap → 1 行折叠。
- c30d 1.2.6 为新一轮模型输出（accepted 21），1.2.5 的两份是缓存答案版（accepted 5，4,168 / 6,032 字符），字节数不作直接对比。
- DSH 原生 f36 输出为散文式摘要，无回查指针、用户原话被转述，且有两处事实错误（称未读过代码——实际已读；测试数 203——最新为 201）。

## 三、未做 / 已知限制

- 压缩输出仍以推理为主（主表 5,634 / 6,698，84%）；`nosigReasoningEffort` 保持为空、继承会话，未作干预。
- 1.2.4 没有完整 40 局评测数据（只有 10 局局部复跑）。
- DSH 原生与全历史两列是 2026-12-04（1.1.7 时期）的旧值，本次未重跑。
- f36 旧 ledger 条目（1,318 条）没有 `sourceSeq`，索引只能给标签；后续新写条目起带 `read_history #seq`。
- 工作区残留未跟踪文件 `experiments/2026-12-16-ab-session-c30d/input-validation.json`（重放产物，未提交）。
- 本次只完成 git 提交、tag 与推送；`npm publish` 需要本机 npm 登录凭据（当前 `npm whoami` 为 `ENEEDAUTH`）。
