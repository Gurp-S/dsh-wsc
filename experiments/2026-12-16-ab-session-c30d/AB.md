# WSC A/B 对比：session-c30d224c 同一压缩前上下文

## 输入与方法

- 会话：`session-c30d224c-d564-4565-a6fc-3326b027100a`，来源会话的最后一个压缩事件为 `compaction/summary` seq 9486。
- 上下文：`shadowedRange = 8986..9478`，共 **158 条消息**、**10 个用户请求**。
- 重建校验：`numberedSegment(messages).text` 为 **567,080 字节**，与历史 compaction 记录里的 `single.bytes = 567080` 完全一致；说明送进抽取器的消息集合与顺序一致。
- 抽取前 journal 快照：历史 journal 前 **238 行**（9 个 control、98 条 relation、64 条 receipt、54 个 value）；本次运行从该快照继续。
- 设置：桌面 profile 的 `wsc-config`，包括 `progressBoard: true`、`payloadWorkingset` v2（6 文件 / 700 字符 / 2500 字节）、`ledgerScope`、`ledgerDenoise`、`controlItemCap: 4000` 等；未设置 `passageHead`、`stateRows`，因此分别取默认 false、6。
- 工作区根：为对齐原检查点的路径归一化，重放使用 profile 目录作为 `workspaceRoot`。
- 模型：`new-api` / `deepseek-flash`，同一 baseURL；一次 API 调用（HTTP 200，36.3 秒）。
- 旧样本版本 1.1.9（且 engine.js 手工补过 inject）；新侧是工作区 1.1.10 + 第 1–6 项修改后的代码。
- 关键：run 过程中发现 `parseStateObject` 仍按“保留最前 6 条 done”截断，导致新模型答案里的 req#9/#10 丢失。已将该处改为保留最新 6 条并在 unknown 中披露被省略的旧 done 行，然后用同一份已捕获的模型答案重新装配了最终新检查点。最终对比文件是 `new-checkpoint.md`，不是过程文件 `first-api-checkpoint.md`。

## 总体结果

| 指标 | 旧 1.1.9 | 新（1.1.10 + 修改） | 变化 |
| --- | ---: | ---: | ---: |
| 文件字节数（含 wrapper） | 10,546 | 9,438 | **−1,108（−10.5%）** |
| 检查点 body 字节数 | 10,203 | 9,094 | −1,109 |
| 抽取 accepted / rejected | 8 / 2 | 6 / 0 | 模型输出变化 |
| 输入 / 输出 tokens | 157,760 / 3,654 | 157,894 / 4,125 | +134 / +471（含 reasoning 3,368） |

## 分块字节对比

| 区块 | 旧 | 新 | 变化 |
| --- | ---: | ---: | ---: |
| Latest request | 87 | 87 | 0 |
| User requirements | 2,482 | 2,482 | 0 |
| Current state | 487 | 744 | +257 |
| Next step | 171 | 55 | −116 |
| Open / Unknown | 641 | 263 | −378 |
| Unresolved error | 224 | 224 | 0 |
| Progress | 753 | 0 | **−753** |
| Working set | 2,377 | 2,377 | 0 |
| Ledger | 1,428 | 1,310 | −118 |
| Recent changes | 146 | 146 | 0 |
| Checks | 97 | 97 | 0 |
| Evidence index | 1,259 | 1,259 | 0 |

User requirements、Working set、Recent changes、Checks、Evidence index、Unresolved error 均与旧检查点**逐字节一致**；这验证了重放 harness 的确定性部分与原运行一致。Progress 被移除是因为它只重复了 state。

## 状态区对比

**旧检查点状态**

- Done：req#2、req#3、req#6
- Next：调用 `compact_context` 触发压缩，再读 `compactions.jsonl` 确认提交
- Open：req#10（说本次压缩的检查点是否已提交尚未核对）
- Unknown：一条合并的 `Not tracked:` 行，末尾 `req#9 (桥接` 被 200 字符硬切截断

**新检查点状态**

- Done：req#5、req#6、req#7、req#8、req#9、req#10（模型答案里 req#3–req#10 都是 done，但 `stateRows=6` 只能显示最新 6 条）
- Next：`None (latest request asks for no action)`
- Open：无
- Unknown：
  - `Not tracked: req#1 (...)`
  - `Not tracked: req#2 (...)`
  - `State row cap: omitted 2 earlier done: req#3, req#4`

## 结论与观察

**第 1–6 项的直接收益**

- 200 字符硬切不再发生：omitted 请求各自成行，不再截断；`stateRows` 溢出现在也会显式披露被省略的 req#3、req#4。
- Progress 的零增量重复被移除（−753 B）。
- 旧版自指的 `Next: 调用 compact_context...` 和 `Open: req#10` 消失了；本次模型把压缩请求本身归入 done，并给出 `next: []` / `nextState: none`。
- 模型把 answered-in-place（req#5/#8 等）归入了 done，未再产生旧版那种英文/中文原因驱动的 `Not tracked` 误分类；解析器不再自己根据 `why` 前缀改写 done/omitted。
- 状态 ID 覆盖：旧版靠一条截断的合并行覆盖 req#1、4、5、7、8、9；新版 req#1/#2 为 Not tracked，req#3/#4 由 row-cap 披露行点名，req#5–10 为 done，10 个请求都有归属。

**仍需注意**

- req#2 的 1,510 B 报错日志、Working set 的 2,377 B、Unresolved error 224 B、Evidence index 1,259 B 按设计仍保留；这些属于第 1–6 项之外的内容策略，不是本次修改目标。
- 默认 `stateRows=6` 意味着本次 req#3/#4（较早的已完成项）只剩披露行，没有原因和 check 细节；若要完整保留 8 条 done，需要提高 `stateRows` 或重新设计行上限策略。这是新的 A/B 暴露、本次只做披露修复的后续决策。
- Ledger 结构从旧版 9 条当前条目 / 86 条归档变为 9 条 / 84 条归档；新抽取 accepted 6、rejected 0，旧抽取 accepted 8、rejected 2。模型答案变化包含提示词变化和采样波动，不能全部归因于代码。新 ledger 中未保留旧版的 `DSH 0.3.0-rc.2` 版本事实，备份路径也由完整路径缩短为目录名；这是本次样本观察到的信息损失，需在更多样本上确认。
- 单样本、旧 1.1.9 vs 新 1.1.10+修改、单次模型调用；以上数字只能说明这份样本，不应据此改默认阈值或保留策略。

## 复现文件

- 输入重建与校验：`replay.mjs`、`input-validation.json`
- 新检查点：`new-checkpoint.md`（body 为 `new-checkpoint-body.txt`）
- 模型原始答案：`model-answer.txt`
- 使用设置：`settings-used.json`
- 最终运行指标：`telemetry.json`
- API 调用指标：`api-telemetry.json`
