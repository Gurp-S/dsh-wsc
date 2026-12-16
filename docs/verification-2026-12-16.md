# WSC 降噪验证：同上下文对照与多样本（2026-12-16）

本文记录两项验证，都基于已有 DSH 会话数据，用 `experiments/2026-12-16-ab-session-c30d/replay.mjs` 完成：

1. **同上下文 A/B**：同一会话、同一份模型答案，只改渲染选项，比较多版本（profile 默认）与 A5 配置的检查点噪音占比。
2. **多样本跨任务类型**：对 7 个不同任务类型的会话重复上述对照，验证降噪是否跨类型成立。
3. **回查指针核对**：验证 `read_history #7714` 是否指向完整原文。

全程不修改 `replay.mjs` 源码；API 答案由内网中转站生成，key 不记录于本文或任何产物。

## 1. 方法

### 1.1 同上下文对照的原理

`replay.mjs --answer <file>` 读取一份结构化的模型提取答案（`relations`/`done`/`open`/`intent` 等 JSON），再用 `--set` 传入的渲染选项生成检查点。同一份答案 + 同一份会话上下文，换一组选项就是一次纯渲染对照——**排除模型、提示词、采样变化**，单独衡量降噪规则的效果。这是 `docs/noise-ab-process.md` Step 5「同答案对照」的定义。

- **旧版本**：不传任何 `--set`，即 `cordis.patch.yml` 的 `wsc-config` 默认值（A 系列选项默认关闭：`controlPreviewMaxBytes=0`、`payloadWorkingsetBodies=all`、`evidenceIndexCompact=false` 等）。
- **新版本 A5**：传入 1.2.1 的推荐配置（`docs/noise-ab-process.md` §6 的 A5 安全组合）。

### 1.2 复现所需的环境适配

`replay.mjs` 的 `loadEvents` 用单帧 `zstdDecompressSync` 读取会话，而磁盘上的 `session.v4.jsonl.zstd` 是**多帧**结构（c30d 有 616 帧），单帧解压只能读到首行 header，会报 `no compaction/summary with shadowedSeqs`。

适配方式（不改源码）：把多帧会话按帧边界解压后拼接成明文，再用 `zstdCompressSync` 压成**单帧** zstd 副本喂给 `replay.mjs --session`。c30d 单帧副本的 `--validate-only` 结果：`rows=158, controls=10, transcriptBytes=567080, matches=true`，与流程文档记录一致。

### 1.3 多样本来源与答案生成

从 `~/.dsh/sessions` 中筛出含 `compaction/summary` 且有配套 `~/.dsh/wsc/nosig/<id>.jsonl` 与 `operations/<id>.jsonl` 的会话。每个样本用 `replay.mjs --call` 对该会话的压缩前上下文生成一份结构化答案（内网中转站，模型 `D-deepseek-flash`），存为各自的 `model-answer.txt`，再用这份答案做旧版/A5 双配置渲染。

### 1.4 噪音/有效口径

沿用 `docs/noise-ab-process.md` §2 的人工分类口径：

- **有效**：续作要用的事实、状态、路径、读取/检查地址、恢复指针、必要披露。
- **噪音**：重复、过期、截断快照、索引密文、失效/截断清单、结构开销（含宿主包装 342 字符）。
- 具体判定：req 里的完整错误日志、Working set 里带 `lines omitted` 的过期正文、Evidence index 的 `| terms:` 密文、Unresolved error、归档计数行、宿主 wrapper → 噪音；其余段落（Latest、需求、State、Next、Open、Ledger 事实、回查指针、披露行）→ 有效。

分类脚本以固定 section 标记切分后逐段统计字符，两份配置用同一脚本，口径一致。

## 2. 结果

### 2.1 同上下文 A/B（7 个样本）

`噪音/总共` 与 `噪音/有效`：

| 任务类型（会话） | 旧版 噪音/总共 | A5 噪音/总共 | 变化 | 旧版 噪音/有效 | A5 噪音/有效 |
|---|---:|---:|---:|---:|---:|
| 飞书桥接 c30d | 60.5% | 16.8% | −43.7pp | 1.53:1 | 0.20:1 |
| 日志降噪 log-noisy | 30.0% | 6.4% | −23.6pp | 0.43:1 | 0.07:1 |
| 长会话改造 long-40 | 14.6% | 4.1% | −10.5pp | 0.17:1 | 0.04:1 |
| bugfix | 30.8% | 8.3% | −22.5pp | 0.44:1 | 0.09:1 |
| constraint | 25.1% | 15.2% | −9.9pp | 0.34:1 | 0.18:1 |
| feature | 23.5% | 5.8% | −17.7pp | 0.31:1 | 0.06:1 |
| refactor | 10.9% | 6.4% | −4.5pp | 0.12:1 | 0.07:1 |

**7/7 样本的 A5 噪音占比都低于旧版本**。有效字符在各样本基本持平（降的是重复、过期、截断快照和索引密文）。

文件字符变化：

| 任务类型 | 旧版字符 | A5 字符 | 降幅 |
|---|---:|---:|---:|
| c30d | 7,861 | 3,436 | −56.3% |
| log-noisy | 10,242 | 6,969 | −32.0% |
| long-40 | 10,844 | 9,915 | −8.6% |
| bugfix | 7,556 | 5,333 | −29.4% |
| constraint | 11,796 | 10,210 | −13.4% |
| feature | 12,485 | 10,277 | −17.7% |
| refactor | 8,223 | 6,897 | −16.1% |

### 2.2 降噪落在哪里（c30d 明细）

OLD → A5 的噪音字符变化：

- 完整错误日志 req#2：1,482 → 0（改成 head/tail 预览 + `read_history #7714` 指针）
- Working set 过期正文：1,941 → 0（只留路径/读取地址/edit delta）
- Evidence index `terms` 密文：530 → 0（只留回查指针）
- Unresolved error：225 → 0（`errorPinActionable` 结构门槛过滤）
- 归档计数文字：233 → 102（compact notes）
- 有效字符：3,107 → 2,857（−8%，主要是需求里错误日志的预览化，状态/指针/ledger 全部保留）

### 2.3 回查指针核对（`read_history #7714`）

A5 检查点 req#2 的截断处写的是 `… [1540 bytes; full text read_history #7714] …`。核对来源会话 `session-c30d224c`（`C:\gitlab\agent-bot\wsc-checkpoint-6bf2661d.md` 的来源，本地已解压）：

| 核对项 | 结果 |
|---|---|
| 指针声明 | 1540 bytes / #7714 |
| seq 7714 是否存在 | 存在，唯一一条 `user/message` |
| 实际字节数 | 1540 字节（1476 字符，36 行 CRLF）——与声明一致 |
| 内容 | 开头 `[error]: [` / `message:'Request failed with status code 400'`，结尾 `附件确认卡发送失败：Request failed with status code 400`，是完整报错块 |
| `read_history` 按 seq 取数 | `engine.js` 用 `eventAt(session, seq)` 取事件全文，`clip(text, 6000)`；1540 < 6000，不会二次截断 |

结论：指针指向正确、字节数精确、全文可达，工具链逻辑上能捞回完整原文。

## 3. API 消耗记录

多样本的答案生成有真实 API 调用（内网中转站 `http://192.168.128.161:3000/v1/chat/completions`，模型 `D-deepseek-flash`）：

| 样本 | API 调用次数 | 总 token | 备注 |
|---|---:|---:|---|
| c30d | 0 | 0 | 复用已有缓存答案 |
| log-noisy | 2 | 41,268 | 第一次返回非 JSON（4111 字符），第二次 shape 修正成功 |
| long-40 | 1 | 10,588 | — |
| bugfix | 1 | 17,448 | — |
| constraint | 1 | 22,114 | — |
| feature | 1 | 18,459 | — |
| refactor | 1 | 20,327 | — |

所有旧版/A5 渲染轮的 `apiAttempts` 均为空（纯渲染，不调模型）。

## 4. 边界与限制

1. **口径是人工分类**，脚本按固定 section 标记统计字符；边界项（如披露行算有效、归档计数算噪音）在 §1.4 明确。换口径会改变绝对百分比，但**不改变 7/7 下降的方向**。
2. **多样本是 7 个**，不是全部 176 个含压缩事件的会话。筛选条件是会话自带配套 nosig/operations 状态且能生成答案；部分 native 臂会话无 WSC 结构，不适用本对照。
3. **答案由模型生成**，多样本各自的答案来自一次 `--call`，存在模型侧波动。但每个样本内部旧版/A5 用的是**同一份答案**，所以样本内的对照不受模型波动影响；跨样本比较看的是趋势，不是精确对齐。
4. **回查验证是逻辑核对**，没有在 DSH 里真实执行一次 `read_history`（环境无法加载 WSC 插件）。pointer 的生成与消费同为 `eventAt/seq` 机制，可靠性高，但非端到端实测。
5. **A5 是 opt-in 配置**，1.2.1 里这些选项默认仍保持旧值；本文验证的是"打开 A5 配置后的收益"，不是"默认值已改"。是否推进默认值见 `docs/noise-ab-process.md` Step 7（需多样本确认，本文即其中一份证据）。

## 5. 结论

- 同上下文、同答案对照下，A5 配置在 7/7 个不同任务类型的会话里都降低了噪音占比（−4.5pp 至 −43.7pp），有效信息基本不丢。
- 降噪来自结构/字节/时序类规则，与任务类型无关；错误日志多、过期正文多的任务收益最大。
- `read_history` 回查指针指向完整原文，字节数精确，逻辑上可捞回。
- 这构成 `docs/noise-ab-process.md` Step 7 所要求的"多样本确认"的一份证据。但"收益存在"不等于"应改默认"——逐条规则的默认化评估见 `experiments/verification-2026-12-16/adr-opt-in-defaults.md`，结论是三条 opt-in 规则都不推进默认值。

## 6. 后续分析（Step 3/4，2026-12-16）

按流程继续"还能优化什么"的分析，产出三项：

1. **可复现的噪音分类工具**：`experiments/verification-2026-12-16/classify.mjs`。起因是本轮发现同一份检查点因口径细节不同会得出不同噪音数（constraint 的被编辑正文、feature 的带地址错误曾被误判为噪音）。脚本把判据写在文件头、输出逐类噪音字符（`noiseKinds`）与逐段有效字符（`sections`），使口径显式可复现。注意：脚本的绝对百分比与本文 §2 的数字因 Working set 正文归属的判据差异略有出入（本文按历史 5 轮口径），但两者在"7/7 样本 A5 噪音下降"这一方向上一致。

2. **一个被否决的"优化点"（重要）**：初看 feature 的 Checks 段有 4 个完整绝对路径（704 字符），疑似可用项目已有的 `relativePath()`（`lib/values.js`）缩短。实施前诊断发现这是假象：replay 默认把 workspaceRoot 设为 profile 目录（注释明确为隔离代码变化），才产生绝对路径；生产环境 `engine.js:1148` 用 session.cwd 设 ROOT，`lib/state.js:161` 在上游已把 path 相对化。用真实 workspaceRoot 做改前/改后对照，字节完全相同——改动是空操作。已撤回 `lib/passage.js` 与 `tests/passage.test.mjs` 的全部改动，469 项测试全过，生产代码零变更。**教训：先确认机制真坏，再修。**

3. **opt-in 规则默认化评估**：见 `experiments/verification-2026-12-16/adr-opt-in-defaults.md`。`passageLatestDedupe`（收益仅 1/7 样本且触及 salience）、`errorPinActionable`（样本中零生效实例、有误删风险）、`evidenceIndexHardRows`（可能删整个 kind 的回查入口）三条都不推进默认，维持 opt-in。

结论：A5 的可控噪音已接近榨干，剩余主要是宿主 wrapper（342 字符，插件不可控）与归档披露（约 100 字符，硬边界禁止删）。在没有新机制或新样本证据前，没有值得实施的进一步代码改动。
