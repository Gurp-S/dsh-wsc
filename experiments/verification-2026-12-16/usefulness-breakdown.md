# A5 检查点「有效内容」逐段明细（供人工判断有用性）

生成日期：2026-12-16
数据来源：7 个样本 A5 检查点（`docs/verification-2026-12-16.md` 的同上下文对照产物）

## 为什么要这份明细

噪音（wrapper / 错误日志原文 / 过期正文 / terms 密文 / 归档计数）已经在 `classify.mjs` 里剔除。剩下的是「有效」内容。但「有效」≠「续作时真会读」——检查点里大量内容是**为合规/可回查保留**的（逐字需求、环境事实），续作时未必逐字用到。

「哪些有用」本质是语义判断（WSC 硬边界：哪条证据对当前任务重要归模型）。脚本无法可靠判定，所以这里列出**每段的字符数和内容样例**，由人判断口径。

## 噪声占比（已剔除部分，供对照）

| 样本 | OLD 噪音占比 | A5 噪音占比 | A5 有效字符 |
|---|---:|---:|---:|
| c30d | 50.0% | 16.8% | 2,857 |
| lognoisy | 18.4% | 6.4% | 6,525 |
| long40 | 14.4% | 4.1% | 9,355 |
| bugfix | 13.4% | 8.3% | 4,889 |
| constraint | 23.2% | 15.2% | 8,661 |
| feature | 7.8% | 4.3% | 9,833 |
| refactor | 10.9% | 6.4% | 6,452 |

## 逐段字符数

| 样本 | 需求逐字 | Ledger | 状态done | 工作集 | Checks | Open/Unknown | Recent | Latest | Next | 证据索引 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| c30d | 721 | 872 | 348 | 487 | 98 | 155 | 145 | 42 | 56 | 169 |
| lognoisy | 3075 | 660 | 741 | 691 | 323 | 213 | 323 | 286 | 147 | 167 |
| long40 | 5963 | 1645 | 283 | 458 | 0 | 679 | 0 | 161 | 383 | 158 |
| bugfix | 1503 | 241 | 607 | 1013 | 605 | 135 | 530 | 88 | 100 | 168 |
| constraint | 3674 | 2109 | 675 | 1611 | 288 | 635 | 351 | 174 | 182 | 168 |
| feature | 3676 | 1891 | 684 | 1422 | 704 | 454 | 578 | 174 | 182 | 169 |
| refactor | 2566 | 2017 | 654 | 343 | 202 | 156 | 159 | 286 | 56 | 115 |

## 各段是什么（内容样例）

- **需求逐字**（`User requirements`）：全部用户请求的逐字原文，标 `authoritative over workspace`。多数是已完成的历史请求。样例（lognoisy）：`1. "headless Read src/parse.js, src/r…`
- **Ledger**（`Current ledger`）：`- Context:` / `- Decision:` 行，多为代码结构、配置、错误历史，带 `read_evidence #N` 回查号。样例（c30d）：`@gurp-s/dsh-wsc/engine: static inject 增加 sessionProjections 后 fiberPhase=active (read_evidence #9431)`
- **状态 done**（`## Current state`）：已完成的 req 及一句话结论，标 `model account; unverified`。样例：`Done: req#5; 已直接说明文件时效与 5 分钟窗口，未读取或修改文件`
- **工作集**（`## Working set`）：最近触碰的文件，含路径、读取地址 `read #N`、编辑 delta 或 `body omitted`。样例：`cordis.patch.yml — read #2575 · body omitted (read-only)`
- **Checks**：哪些编辑被 check 覆盖、哪些没有。样例：`node_modules/@gurp-s/dsh-wsc/engine.js was edited at #9429 and no later check covers it.`
- **Open/Unknown**：未完成动作、未跟踪请求、状态上限省略。样例：`Open (action pending): req#10; Edits to src/parse.js and tests/parse.test.mjs are in place`
- **Recent**：最近编辑。样例：`tests/parse.test.mjs (edit #38): test('parseLine recognizes levels case-insensitively …`
- **Latest**：最新请求（salience）。样例：`用 WSC 进行一次上下文压缩，就是你的压缩工具`
- **Next**：下一步动作，部分样本为 `None (latest request asks for no action)`。样例：`Add a dryRun flag (default false) to parseArgs …`
- **证据索引**（`Evidence index`）：固定 2 条 `[E1]/[E2]` 回查指针。样例：`[E1] m73 note 下面我只根据… (read_history #9189); [E2] test == C:\User… (read_evidence #9334)`

## 三种口径的占比（说明口径如何决定结论）

同一批数据，不同「有用」定义给出差 3 倍的数字：

| 口径 | 假设 | 直接有用/有效 |
|---|---|---|
| 窄 | 只算 Latest/Next/Open/Decision/指针/工作集/带地址错误 | 18%–40% |
| 决策类 | 当前任务 + 下一步 + 未决 + Ledger Decision + 回查指针 | 10%–18% |
| 含记录类 | 逐字需求与状态 done 也是全量交接必需，不算「没用」 | 不细分，有效即有用 |

无法给出唯一客观数字——这正是「有用性归模型」的体现。本明细的价值是把口径变量摆出来，由使用者按续作场景取舍。

## 观察

- 逐字需求 + Ledger 是最大的两块，合计占有效内容 55%–75%。它们是「可回查/权威」驱动，不是「续作直接用」驱动。
- 续作决策相关的段（Latest/Next/Open/Decision/指针）合计通常 <20%。
- 这不必然是缺陷：检查点设计目标是「全量背景交接」，不是「最小续作提示」。把记录类砍掉会让模型在需要权威原文或回查时失去依据。
- 若要真正提升「有用密度」，方向不是删记录类（硬边界不允许），而是让模型侧能更快定位到决策类段——属于展示/检索问题，不是体积问题。
