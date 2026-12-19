# 会话上下文压缩包：f36 与 c30d

这里放的是两个长会话的**压缩前上下文**（重建结果）以及用 WSC 1.2.6 在各自上下文上生成的检查点、校验记录和回放结果。用于在本机复现检查点和检查点对比。

| 压缩包 | 会话 | 压缩事件 | 消息数 | transcript 字节 | journal 前态（行） | 大小 | SHA-256 |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| `f36-context.zip` | `session-f36e57c7-4ea1-427b-a95b-18453b0c5cd3` | seq 9032，range 7114..9024 | 538 | 491,635 | 1,839 | 493,355 | `8a2ba7e8d00e4515c204ad5699ec619bb8f08152396ed5c18e0651ccbd46488b` |
| `c30d-context.zip` | `session-c30d224c-d564-4565-a6fc-3326b027100a` | seq 9486，range 8986..9478 | 158 | 567,080 | 238 | 387,031 | `c931ec758f3a627a29213c2c553fca0d997142f290aadb06289a031a6eee8c95` |

## 压缩包内容（每个 zip 的目录结构一致）

```
<key>-context/
  README.md                     包内说明（含本包的脱敏表）
  context/
    rows.jsonl                  压缩前消息，每行 {seq, eventType, role, message}
    transcript.txt              编号转录（numberedSegment），送进抽取器的文本
    journal-pre.jsonl           压缩前 journal 快照（到该轮 region 的第一条 op 之前）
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

## 重建与校验口径

- 行来自会话文件里最后一个 `compaction/summary` 的 `shadowedSeqs`，按原顺序用 `eventMessage` 映射回消息（`user/message`、`assistant/message`、`tool/result`、`developer/message`、`system/message`）。
- `transcript.txt` 是 `lib/nosig.js` 的 `numberedSegment(messages).text`；c30d 为 567,080 字节，与历史 compaction 记录的 `single.bytes=567080` 一致；f36 原始运行没有记录 expectedBytes。
- `journal-pre.jsonl` 是从 `~/.dsh/wsc/nosig/<session>.jsonl` 取到该轮 region 起始之前（第一个 `control`/`receipt`/`value` op 之前）的快照，行数与 `input-validation.json` 一致。
- `result/` 里的文件是 `replay_f36_release126` / `replay_c30d_release126`（WSC 1.2.6，`D-deepseek-flash`）的原样拷贝。

## 脱敏

上下文里的凭据和标识替换成了**等长伪值**（字符长度、字节数不变，transcript 字节数校验仍然成立；可直接本地测试）：

- 飞书 `APP_SECRET`（仅 f36 行内出现）→ 32 位伪串
- 飞书 appId `cli_…`、open_id `ou_…`、chat_id `oc_…`
- 内网地址 `192.168.128.161` → `198.100.128.161`
- 5 个 8 位卡片短 token（及对应 dshpick 前缀）
- npm 维护者邮箱 → 假邮箱

具体伪值见每个 zip 内 `README.md` 的表格。包内不含真实凭据；未列出的路径、命令、输出与代码片段保持原样。
