# 会话上下文压缩包：f36 与 c30d

这里放的是两个长会话的**完整会话上下文**（全部事件流、全程消息转录、全部历史压缩摘要）以及**最后一次压缩的输入**（重建消息、编号转录、journal 快照），再用 WSC 1.2.6 在该输入上生成检查点、校验记录和回放结果。用于在本机复现检查点、做检查点对比或补充分析。

| 压缩包 | 会话 | 完整事件数 | 解压后字节 | 历史压缩 | 最后压缩（输入消息 / transcript） | zip 大小 | SHA-256 |
| --- | --- | ---: | ---: | ---: | --- | ---: | --- |
| `f36-context.zip` | `session-f36e57c7-4ea1-427b-a95b-18453b0c5cd3` | 11,751 | 24,509,134 | 6 次 | seq 9032，range 7114..9024，538 条，491,635 字节 | 10,906,733 | `f065b7961fb6f7851e399389ef9a079fd55fb37e200aae84524b2149559faac9` |
| `c30d-context.zip` | `session-c30d224c-d564-4565-a6fc-3326b027100a` | 9,991 | 20,524,213 | 7 次 | seq 9486，range 8986..9478，158 条，567,080 字节 | 8,983,622 | `687312cd14f04c50b194b861c5cf8f7a0151d3388200bac556c6938daa2f650b` |

> 关于「512K+」：README 里的「f36（512K+ 长会话，6 次历史压缩）」指 WSC 的 `512000` tokens 上下文容量档位/长会话标注，不是归档文本只有 512 KB；f36 最后一次压缩调用的 prompt 为 151,524 tokens，完整会话解压后 24.5 MB。上一版包只装了最后一次压缩的输入段（f36 491,635 字节 ≈ 480 KB），这一版已补上整个会话。

## 压缩包内容（每个 zip 的目录结构一致，17 个文件）

```
<key>-context/
  README.md                     包内说明（含本包的脱敏表）
  context/
    full-session.jsonl          完整会话事件流：header + 全部事件（f36 11,751 / c30d 9,991），脱敏后 24,509,134 / 20,524,213 字节
    full-session.zstd           同一份事件流的 zstd 单帧压缩（3,930,394 / 3,182,936 字节），可直接作 replay.mjs 的 --session 输入
    full-transcript.txt         全会话消息渲染（5,932,663 / 5,225,264 字节），含 reasoning、tool-call、工具结果与各次压缩摘要
    compaction-summaries.md     全部 6 / 7 次历史压缩的 summary 正文、shadowed 范围与 token 数
    rows.jsonl                  最后一次压缩的输入消息，每行 {seq, eventType, role, message}（538 / 158 行）
    transcript.txt              最后一次压缩的编号转录（numberedSegment），491,635 / 567,080 字节
    journal-pre.jsonl           压缩前 journal 快照（1,839 / 238 行）
  validation/
    input-validation.json       还原校验（行数、角色分布、transcript 字节数、journal 前态）
    settings-used.json          该次回放使用的 WSC 配置
  result/
    new-checkpoint.md           WSC 1.2.6 检查点（含 wrapper）
    new-checkpoint-body.txt     检查点正文
    new-state.json              抽取得到的状态对象
    telemetry.json              调用与抽取统计
    extraction-result.json      抽取 attempt 摘要
    model-answer.txt            模型原始答案
    model-reasoning.txt         模型推理
```

## 完整会话与最后一段输入的区别

- `full-session.*` / `full-transcript.txt` / `compaction-summaries.md` 是**整个会话**：f36 从 seq 15 到 11750（含 seq 623、1692、3532、5192、7113、9032 六次 `compaction/summary`）；c30d 到 9990（含七次压缩）。
- `rows.jsonl` / `transcript.txt` / `journal-pre.jsonl` 只覆盖**最后一次压缩**的 shadowed 区间，是 `replay.mjs` 复现 1.2.6 检查点时的实际输入，保持上一版不变（字节数、校验结果一致）。
- 完整会话事件流的字节数与原始 `*_single.zstd` 解压结果完全一致（等长替换），`full-session.zstd` 是脱敏后重新压缩的单帧文件。

## 重建与校验口径

- `full-session.jsonl` 来自会话单帧快照的原始事件（`zstd` 解压 → 逐行 JSON，第一行为 header）；所有凭据/标识做等长替换，行数与字节数不变。
- `rows.jsonl` 的行来自会话文件里最后一个 `compaction/summary` 的 `shadowedSeqs`，按原顺序用 `eventMessage` 映射回消息（`user/message`、`assistant/message`、`tool/result`、`developer/message`、`system/message`）。
- `transcript.txt` 是 `lib/nosig.js` 的 `numberedSegment(messages).text`；c30d 为 567,080 字节，与历史 compaction 记录的 `single.bytes=567080` 一致；f36 原始运行没有记录 expectedBytes。
- `journal-pre.jsonl` 是从 `~/.dsh/wsc/nosig/<session>.jsonl` 取到该轮 region 起始之前（第一个 `control`/`receipt`/`value` op 之前）的快照，行数与 `input-validation.json` 一致。
- `result/` 里的文件是 `replay_f36_release126` / `replay_c30d_release126`（WSC 1.2.6，`D-deepseek-flash`）的原样拷贝。

## 脱敏

上下文里的凭据和标识替换成了**等长伪值**（字符长度、字节数不变，transcript 字节数校验仍然成立；可直接本地测试）：

- 飞书 `APP_SECRET`、2 个 appId（及短前缀）、open_id（4 个）、chat_id（3 个）
- 内网地址 `192.168.*` → `198.100.*`、`172.16.3.2` → `203.16.3.2`、`10.0.0.*` → `18.0.0.*`
- 7 个卡片短 token / `dshpick` 前缀、2 个 18080 回调 token
- 主机名 `V-CBT128-R-chatbi-001` → `V-HOST12-R-chatbi-001`
- npm 维护者邮箱 → 假邮箱

具体伪值见每个 zip 内 `README.md` 的表格。包内不含真实凭据；未列出的路径、命令、输出与代码片段保持原样。
