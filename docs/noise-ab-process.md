# WSC 降噪迭代流程（固定）

本文件记录 2026-12-16 起使用的降噪迭代流程。后续按同一流程执行，避免每轮口径漂移。

## 1. 硬边界

确定性规则只处理**可核验事实与结构**：

- 文件被 read / write / edit 的事件事实；
- 字节数、字符数、位置、序号、recency、条数上限；
- 精确文本匹配、用户声明的 open 清单；
- 机械解析出的结构（例如 JSON 键、YAML 头）。

语义判断归模型：

- 哪条请求 done/open/answered/next；
- 哪个文件、哪条证据、哪个错误对当前任务重要；
- 请求内容是否“像日志/像噪声”；
- 文件相关性、证据相关性的排序或过滤。

任何确定性语义启发式（词表、相关性打分、按文件类型降权、日志识别、错误重要性判断）**不能作为默认规则**；只有经过 >95% 覆盖样本验证后才可讨论。本轮不新增模型调用。

## 2. 固定对照与指标

每轮记录三组基线：

- **B**：上一稳定的旧版本检查点（当前是 1.1.9 样本）。
- **A_prev**：上一轮修改后的检查点。
- **A_new**：本轮修改后的检查点。

同时做**同答案对照**：用同一份 `model-answer.txt`，只改变渲染选项再生成一次。它用于排除模型/提示词/采样变化，单独衡量降噪规则。两次的 State/Ledger 应保持一致，差异应落在目标区块。

主指标（沿用 2026-12-16 口径，人工逐项分类）：

- 以完整 Markdown 文件的**字符数**为主，同时记录文件字节数、body 字节数；
- **有效** = 继续工作要用的事实、状态、路径、读取/检查地址、恢复指针、必要披露；
- **噪音** = 重复、过期、截断快照、索引密文、失效/截断清单、结构开销等；
- 输出 `噪音/有效` 和 `噪音/总共`；分类边界有歧义时同时给敏感性结果。

分段同时记录：Latest、User requirements、Current state、Next step、Open/Unknown、Unresolved error、Progress、Working set、Ledger、Recent changes、Checks、Evidence index。

## 3. 每轮步骤

### Step 1 — 固定基线

读取 B、A_prev 和上一轮 `AB.md`；确认当前噪声、有效、字节和分段数字。不要用未记录的臆测数字。

### Step 2 — 还原同一压缩前上下文

从会话 `compaction/summary` 事件取 `shadowedSeqs` 和 `shadowedRange`，还原消息顺序；用 `numberedSegment(messages).text` 的字节数与历史操作记录的 `single.bytes` 对齐校验。压缩前 journal 快照取到该轮第一条 region control/value/receipt 之前。设置取当前 profile 的 `wsc-config` 加上本轮显式 `--set` 覆盖。

当前 harness：

`experiments/2026-12-16-ab-session-c30d/replay.mjs`

### Step 3 — 分析

用统一格式写每个问题：

> **问题**：一句话说明是什么。  
> **发生在哪**：文件、行号、设置或 API 记录。  
> **证据**：字节/字符、行内容、事件 seq 或对照结果。  
> **分类**：确定性可修 / 模型侧 / 需多样本。  
> **可做的机械修复**（可选）：只列不触碰语义的改法。

按“剩余噪音贡献 × 规则可接受性”排序。不要因为某块小就忽略最大块。

### Step 4 — 实施

- 只实现 Step 3 标为确定性可修的项；
- 新行为默认保持旧值，先通过 profile 覆盖做 A/B；单样本不改默认；
- 同时补测试；
- 不把语义启发式伪装成机械规则；
- 不删除透明度披露来“降噪”，除非明确是产品决策。

### Step 5 — A/B

优先用同一模型答案做渲染选项对照；需要改 prompt 或换模型时才重新调用 API。调用时候选 key 若与 profile 默认不同，先查 `/v1/models`，记录实际可用模型和响应中的模型名；**不得把 key 打印或写进输出**。

调用命令模板：

```powershell
node experiments/2026-12-16-ab-session-c30d/replay.mjs --call `
  --out-dir experiments/<日期>-<实验名>/final `
  --key-file "$env:USERPROFILE\Desktop\api_key_deepseek（少用）.txt" `
  --model <可用模型> `
  --set payloadWorkingsetBodies=current `
  --set payloadWorkingsetFiles=3 `
  --set controlPreviewMaxBytes=1200 `
  --set controlPreviewChars=80 `
  --set evidenceIndexCompact=true `
  --set evidenceIndexRows=6 `
  --set evidenceIndexLabelChars=16 `
  --set evidenceIndexHardRows=2 `
  --set omittedTopics=false `
  --set errorPinActionable=true `
  --set passageCompactLabels=true `
  --set passageCompactNotes=true `
  --set passageLatestDedupe=false
```

同答案对照：

```powershell
node experiments/2026-12-16-ab-session-c30d/replay.mjs `
  --answer experiments/<实验>/final/model-answer.txt `
  --out-dir experiments/<实验>/same-answer-old-options
```

当前中转站对少用 key 只列出 `D-deepseek-flash`、`AU_Qwen3-235B-A22B`；少用 key 请求 `deepseek-flash` 会返回 `model_not_found`。若确实使用，要写进报告，不能假装与基线模型相同。

### Step 6 — 验证与报告

- 运行：

```powershell
Push-Location .
$files = Get-ChildItem tests -Filter *.test.mjs | ForEach-Object { 'tests/' + $_.Name }
node --test --test-isolation=none @files
Pop-Location
```

- 写 `AB.md`：方法、基线、结果表、同答案对照、剩余问题、限制、文件路径；
- 写本轮 `ANALYSIS-*.md`；
- 记录 API 调用次数、token、是否触发 shape retry；
- 给出下一轮候选和“不做什么”。

### Step 7 — 何时推进默认值

单样本只用于发现和局部验证。至少多样本（不同任务、不同 profile 开关、不同语言）确认不对续作产生负面影响后，才考虑改代码默认值；否则保持选项默认旧行为，在 profile 中按需启用。

## 4. 已知固定事实

- DSH 外层 checkpoint 包装（首行说明、`<compacted-summary>` 标签等）约 344 字符，由宿主生成，插件不可删除。
- 当前 `stateRows` 默认 6；模型答案超过 6 条 done 时，只显示最新 6 条，并在 Unknown 中披露被省略的请求编号。它是状态上限问题，不在降噪指标里。
- 当前最终降噪产物（第五轮 A5）：`experiments/2026-12-16-noise-fix-c30d/round5-final/new-checkpoint.md`。
- 上一轮 A4：`experiments/2026-12-16-noise-fix-c30d/round4-final/new-checkpoint.md`；A5 的增量报告：`experiments/2026-12-16-noise-fix-c30d/AB-round5.md`。
- 当前基线 B：`C:\gitlab\agent-bot\wsc-checkpoint-6bf2661d.md`。
- 同会话、同压缩前上下文、同设置的还原校验：transcript 字节 567,080 B，158 条消息，10 个用户请求。
- `evidenceIndexRows` 是先按 kind 保证每类至少一条、再按配额补行的上限，不是硬上限；本样本设置为 4 仍然输出 6 条。第三轮新增 `evidenceIndexHardRows`，在过滤掉 value 行后做绝对切片；本轮 4 条生效。它可能删掉整个 kind，需作为 opt-in 使用。
- `payloadWorkingsetFiles=1` 会降低总量但删掉只读路径（主口径下是有效信息）；A3 最终保留 files=3，激进组合另存为 `round3-all`。
- `passageCompactLabels` 只压缩静态标签；本流程保留 session log / authoritative / fetch-by-key 等语义，放弃更激进的删词版本。当前 A5 仍保留 files=3、只读路径和透明度行。
- `evidenceIndexLabelChars` 的下限是 16；低于下限会回退到 48，不是夹到下限。`controlPreviewChars` 下限是 80。要再降低需要改 schema 下限。
- `passageLatestDedupe` 是 exact duplicate 的 opt-in；本轮已验证但未写入 A5 最终 profile。

## 5. 禁止事项

- 不在输出、日志、报告中记录 API key；
- 不用语义相关性、日志识别、文件类型降权等规则冒充确定性修复；
- 不只凭单样本改默认阈值；
- 不靠删除可回查指针、open 保护或透明度披露来换取体积下降；
- 不把模型侧的归类错误写成确定性引擎逻辑（应改 prompt 或在模型侧解决）。
