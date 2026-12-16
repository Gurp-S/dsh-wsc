# 降噪分析（第二轮）：当前最终 A 的剩余问题

分析对象：`final/new-checkpoint.md`（1.1.10 + 本轮降噪修复，使用少用 key 的 D-deepseek-flash 生成）。

当前基线：完整文件 5,406 字符 / 6,508 字节，body 5,062 字符。按上一轮口径：噪音 2,787 字符（51.6%），有效 2,619 字符，噪音/有效 1.06:1。若把新增的 3 条只读路径行算作噪音，则约 59.5% / 1.47:1。

## 1. 剩余噪音构成

| 类别 | 字符 | 说明 |
| --- | ---: | --- |
| 结构/包装开销 | 752 | 其中 DSH 外层包装约 344 字符不可由插件控制；约 144 字符是 Recent changes（上一轮被归入结构残差）；余下约 264 字符是标题/空行/前缀 |
| Working set 中 engine.js 正文 | 599 | 被编辑文件的截断正文；头部已有完整 edit delta |
| Evidence index | 529 | 6 个紧凑条目，仍是密文索引 |
| req#2 预览内容 | 339 | 旧报错日志的头尾预览；指针和披露行已单独计为有效 |
| 未解决 grep 报错 | 224 | app.asar 搜索失败，无 command/location |
| 已归档账本计数行 | 232 | 84 条归档及分类计数 |
| State 中的失效/截断行 | 112 | Not tracked 行 54 + State row cap 披露 58 |
| 合计 | 2,787 | 占总量 51.6% |

## 2. 可继续降噪的候选（按建议顺序）

### 候选 1：Working set 中被编辑文件的“陈旧正文”仍保留

- **问题**：`payloadWorkingsetBodies: edited` 只跳过只读文件正文；被编辑文件仍显示头尾截断快照。样本里 engine.js 是“先读后编辑”，正文已经不是当前版本，仍占 599 字符；编辑 delta 已经在头部。
- **发生在哪**：`final/new-checkpoint.md` 第 64–76 行；代码在 `lib/workingset-v2.js` 的 render：只有 read-only 无编辑才省略正文。
- **具体证据**：Working set 中 engine.js 正文 599 字符，含 `… 20 lines omitted …`；同一条目头部已经给出 `edited #2619 (+1/−1)` 的完整新内容。
- **边界**：snapshot clock < edit clock 是事件事实，不需要语义判断。可新增 `bodies: "current"`（或 `stale: "omit"`）策略：只对当前快照或在 read 后的 re-read 正文保留；陈旧快照只保留头部/edit delta。也可以保持 `edited`，把它作为下一实验臂。
- **预计**：单样本减少约 599 字符。
- **风险**：保留正文可减少模型重读，尤其在需要继续编辑上下文时；需要续作 A/B，不能只按体积决定。

### 候选 2：Working set 的只读路径条目增多，其中 3 条是新增的 432 字符

- **问题**：正文省略后同样大小的 sectionCap 容纳了更多文件条目；5 个只读条目只剩路径和读取地址，其中 3 个是本次才出现的路径，合计 432 字符，且包含很长的 app.asar 路径。它们是否有用没有被证明。
- **发生在哪**：`final/new-checkpoint.md` 第 59–63 行；来自 `maxFiles: 6` 和按 lastTouch 排序的选择。
- **具体证据**：新增路径为 stream-card.js（100 字符）、locate-docs.md（209 字符）、README.md（123 字符）；当前 working set 6 个条目，其中 5 个只有路径。若把它们算噪音，噪音占比从 51.6% 变为约 59.5%。
- **边界**：这是“保留多少文件”的机械策略，不是语义相关性打分。最简单的下一步是把 `payloadWorkingsetFiles` 从 6 降到 3 做 profile 实验；如果要“只保留被编辑文件”，就需要明确它是减少文件数量的规则，仍应经过 A/B，不能按文件类型/词重叠过滤。
- **预计**：`maxFiles: 3` 会去掉最旧的 3 个路径条目（约 432 字符），保留 cordis.yml、package.json、engine.js；`maxFiles: 1` 则只剩 engine.js。
- **风险**：只读分析型任务可能需要最近读过的文件；需要多样本看 re-read 和续作成功率。

### 候选 3：Evidence index 还能继续压缩，但回查能力要一起测

- **问题**：紧凑模式 + 6 条后仍有 529 字符，6 个条目的标签长度 69–126 字符，仍含说明性长句。
- **发生在哪**：`final/new-checkpoint.md` 第 94 行；设置 `evidenceIndexCompact: true`、`evidenceIndexRows: 6`。
- **具体证据**：6 个条目长度分别为 105、69、69、75、75、126 字符（含前缀/分隔）；第 4 条“Base directory for this skill…”和第 6 条 README 条目是典型长标签。
- **边界**：降低行数、缩短 label 的字符上限（例如 32）、减少前缀都是机械格式规则；不按“是否相关”筛条目。机械删除来源可能降低 read_evidence 的可发现性。
- **预计**：`evidenceIndexRows: 4` 预计去掉约 200 字符；label 上限 32 可再省几十至一百多字符。
- **风险**：回查入口变少；必须同时记录 read_evidence 使用/命中，不只看体积。

### 候选 4：req#2 预览仍可再短一点

- **问题**：预览默认 `controlPreviewChars: 300`，当前 req#2 预览块 339 字符；对“报错日志”类旧请求，头尾 300 字符仍主要是旧 JSON。
- **发生在哪**：`final/new-checkpoint.md` 第 8–22 行；设置 `controlPreviewChars: 300`。
- **具体证据**：req#2 预览块 339 字符，其中包含 15 行旧 JSON；指针和披露行已经保留回查入口。
- **边界**：把 `controlPreviewChars` 降到 160–200 是纯长度规则；不是识别“日志”。但会减少预览里的具体错误信息。
- **预计**：降到 180 可省约 120 字符。
- **风险**：如果旧请求依赖首尾细节，预览信息变少；需多样本/续作检查。

### 候选 5：Unresolved error 仍未处理

- **问题**：当前仍把一次 grep 搜索失败固定为 Unresolved error，224 字符；它没有可用 command，没有文件:行号，`blocking: unknown`。
- **发生在哪**：`final/new-checkpoint.md` 第 53–56 行；`lib/error-pin.js` 的 `errorContextOf` 只要求错误外观、位置不属于工作区之外，取最新的匹配结果。
- **具体证据**：错误行是 `grep search failed (exit 2): rg: ...\app.asar\dsh: IO error`，`command` 为空，`blocking: unknown`；它没有形成可执行的阻塞项。
- **边界**：可讨论“只 pin 有 command 或 file:line 的错误”这种结构性门槛；不能判断“这个错误是否重要”。如果错误没有地址/命令，默认保留或折叠都应作为显式策略实验。
- **预计**：若折叠/省略，可省 224 字符。
- **风险**：真实的未知错误可能需要被保留；当前样本不能证明它是噪声。

### 候选 6：归档计数行和结构开销

- **问题**：归档行 232 字符，仍只有分类计数；结构开销 752 字符，其中 DSH wrapper 344 字符由宿主控制，插件不能删除。
- **发生在哪**：`final/new-checkpoint.md` 第 87 行、文件头部/各节标题。
- **边界**：归档行可缩短（例如仅保留数量和 journal 指针）或把 `omittedTopics` 关掉；但这会降低之前的透明度目标，属于产品取舍。结构开销方面，插件内部剩余标题/空行约 264 字符，收益小且影响可读性；DSH wrapper 不可控。

## 3. 非噪音问题（同轮观察）

- 最终模型答案有 9 条 done，但默认 `stateRows=6` 只展示 6 条，`req#1/#3/#4` 只在 `State row cap` 披露行出现。修复方式是提高 stateRows 或重新设计行上限；这不是降噪。
- 最终抽取 accepted 5 / rejected 2，关系 `WSC 启动失败根因` 未进入 ledger；第一次 API 返回非 JSON，触发一次 shape retry。属于模型/prompt 输出差异，不能通过机械降噪规则修复。
- 本样本的第二轮 A/B 使用少用 key 的 D-deepseek-flash（响应 model 为 deepseek-flash），与 B/A_prev 的调用并不完全同模型/同采样。下一步继续用“同答案渲染对照”隔离确定性收益。

## 4. 本轮不做

- 不按“文件与当前请求相关”做词重叠/语义排序；
- 不按文件类型、文件名、配置/元数据身份排除文件；
- 不识别“日志类请求”后按内容截断；
- 不按证据/错误重要性过滤；
- 不在单样本上直接改默认值。

## 5. 建议下一轮顺序

1. Working set：`current` 正文策略（陈旧快照只留 delta）+ `maxFiles` 3 的 profile A/B；两项都是结构性规则，可先用同一模型答案做确定性对照。
2. Evidence index：rows 6→4 和 label 上限 32 的 A/B，同时记录回查入口受影响情况。
3. req#2 预览：`controlPreviewChars` 300→180 的 A/B；检查旧请求首尾信息是否仍足够。
4. Unresolved error：评估“无 command 且无 file:line 时折叠为一行/省略”的结构性门槛；如做，先作为 opt-in。
5. 归档行/结构开销最后处理；DSH wrapper 不在插件控制范围。
