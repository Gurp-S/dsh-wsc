# WSC 降噪修复 A/B：session-c30d224c

## 口径

- 输入和上一轮相同：`compaction/summary` seq 9486，`shadowedSeqs` 158 条消息、10 个用户请求；重建的 transcript 为 **567,080 字节**，与历史记录一致。
- 旧对照 B：1.1.9 样本 `C:\gitlab\agent-bot\wsc-checkpoint-6bf2661d.md`。
- 前一轮 A0：1.1.10 + 第 1–6 项修改时的检查点，即 `experiments/2026-12-16-ab-session-c30d/new-checkpoint.md`。
- 最终 A：当前代码 + 新渲染选项。
- 噪音/有效沿用上一轮的人工字符口径（整份 Markdown 字符；有效为继续工作要用的状态、事实、路径、检查；噪音为重复、截断内容、索引密文、失效/截断信息、结构开销等）。

## 修复选项

最终 A 使用的 profile 覆盖值（这些选项默认仍保持旧行为，需要时写入 profile）：

```yaml
payloadWorkingsetBodies: edited
controlPreviewMaxBytes: 1200
controlPreviewChars: 300
evidenceIndexCompact: true
evidenceIndexRows: 6
```

对应改动：

- Working set 的只读文件只保留路径/读取地址，不再携带截断正文；被 write/edit 的文件继续保留正文。
- 早于最新、非 open、超过 1,200 字节的用户请求显示头尾预览，并带 `read_history #seq` 精确指针；最新请求和 open 请求不截断。
- Evidence index 使用紧凑格式并限制为 6 行（仍按原来的机械配额选取）。
- `read_evidence` 来源地址只取模型明确引用的 tool 消息；模型引用指令也已更新。

## 主要结果

| 指标 | B 旧 1.1.9 | A0 1.1.10+前修复 | A 最终降噪 |
| --- | ---: | ---: | ---: |
| 文件字节 | 10,546 | 9,438 | **6,508** |
| 文件字符 | 8,857 | 8,055 | **5,406** |
| 噪音字符 | 6,477 | 5,897 | **2,787** |
| 有效字符 | 2,380 | 2,158 | **2,619** |
| 噪音 / 有效 | 2.72 : 1 | 2.73 : 1 | **1.06 : 1** |
| 噪音 / 总共 | 73.1% | 73.2% | **51.6%** |

说明：A 的有效字符里把新增的只读文件路径/读取地址行和 123 字符的预览披露行算作有效。如果把新增的 3 条只读路径行（共 432 字符）改算噪音，则 A 约为噪音/有效 1.47:1、噪音/总共 59.5%；仍明显低于 B 的 73.1%。这是人工分类的边界，不影响总量结论。

## 同答案对照：排除模型输出变化

用最终 A 的同一份 `model-answer.txt`，只改变渲染选项，再生成一次检查点：

| 设置 | 文件字节 | 文件字符 |
| --- | ---: | ---: |
| 同一答案 + 旧渲染选项 | 9,056 | 7,861 |
| 同一答案 + 新渲染选项 | **6,508** | **5,406** |
| 差值 | **−2,548（−28.1%）** | **−2,455（−31.2%）** |

两次的 State 与 Ledger 字节完全一致，差异都来自降噪渲染：

- req#2 的完整块从 1,446 字符变为 339 字符预览（另有 123 字符披露行）；
- Working set 从 2,376 字节降到 1,520 字节，只读文件正文不再出现；
- Evidence index 从 1,127 字符降到 529 字符，去掉 `terms` 并限制条目。

## 最终 A 的结构

- Working set：进入 6 个文件条目；5 个只读条目只有路径和读取地址（`body omitted (read-only)`），`engine.js` 因有编辑保留正文和 edit delta。
- User requirements：req#2 显示头尾预览，含 `full text read_history #7714`；最新请求和 open 请求保持完整。
- Current state：Done 6 条（req#5–10），Next 为 `None`，Unknown 两条（req#2 Not tracked、State row cap 披露 req#1/#3/#4）。
- Ledger：8 条 active；来源地址现在是 `#9431`（inject 修复）、`#9423`（备份）、`#9323`（版本）、`#9478`（工具注册）、`#9268`（cordis 配置），上一轮的 `#9247`/`#9067` 错指已不再出现。
- Evidence index：6 个条目，紧凑格式，529 字符。
- 仍需注意：模型答案有 9 条 done，但默认 `stateRows=6` 只展示最新 6 条，req#1/#3/#4 仅靠披露行点名；这是状态行上限问题，不是本轮降噪目标。最终抽取 accepted 5 / rejected 2，`WSC 启动失败根因` 关系未进入 ledger，需要多样本确认。

## 模型/API 说明

- 少用 key 对应的可用模型只有 `D-deepseek-flash` 和 `AU_Qwen3-235B-A22B`；当前中转站对少用 key 的 `deepseek-flash` 返回 `model_not_found`，因此最终使用 `D-deepseek-flash`，响应的 model 字段仍为 `deepseek-flash`。
- 最终调用共 2 次：第一次 HTTP 200 但内容不是 JSON（2,192 字符），按 single-pass 的 shape retry 重试一次后成功（1,884 字符）。总输入 315,858 tokens，总输出 15,061 tokens（其中 reasoning 13,384）；两次耗时约 33.5s 和 33.6s。不能把这部分成本变化归因于降噪选项，因为模型/提示词和重试都变了。
- 确定性对照使用同一份模型答案，因此可以单独看降噪设置的效果。

## 结论

1. 降噪选项在**同一模型答案**下把总量再压低约 31%，主要来自 Working set 只读正文、req#2 预览和 Evidence index 紧凑化。
2. 最终 A 相对旧 1.1.9 样本：文件字节 −38.3%，字符 −39.0%；人工字符口径的噪音占比从 73.1% 降到约 51.6%（保守归类约 59.5%）。
3. 未处理的小项仍在：Unresolved error 224 字符、归档计数行 232 字符、结构开销约 752 字符（其中 DSH 外层固定说明约 344 字符由宿主控制）。
4. 代码默认值保持旧行为，避免单样本直接改默认；建议先在 profile 中试用上述 5 个选项，多样本通过后再考虑默认值。

## 文件

- 最终检查点：`final/new-checkpoint.md`
- 最终指标：`final/telemetry.json`、`final/model-answer.txt`
- 同答案旧选项对照：`same-answer-old-options/new-checkpoint.md`
- 旧答案 + 新选项确定性对照：`smoke/new-checkpoint.md`
- 输入校验：`final/input-validation.json`
- 测试：463 项全部通过
