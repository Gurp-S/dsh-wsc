# 降噪分析（第四轮）：A3 的剩余噪音

分析对象：`round3-final/new-checkpoint.md`（A3 安全组合）。

基线：3,677 字符 / 4,703 字节；约 1,467 噪音 / 2,210 有效，噪音占比 39.9%，噪音/有效 0.66:1。

## 可继续处理的结构项

1. **静态标签与说明文字**：`User requirements (verbatim from the session log; authoritative over the workspace):` 占 84 字符；`Latest request`、`Evidence index (fetch by key)`、`Ledger (current)` 也可在不改变正文的情况下压缩。
2. **Evidence index**：4 条 / 24 字符标签后仍占约 295 字符；可以继续降低展示条数和标签上限，但会增加回查入口丢失风险。
3. **req#2 预览**：`controlPreviewChars=120` 时预览块仍约 169 字符；已有 `read_history` 指针。
4. **归档通知**：`omittedTopics=false` 后归档行约 153 字符，仍包含 superseded 提示。
5. **State 披露**：Not tracked 与 State row cap 约 112 字符；属于透明度/状态上限问题，不在本轮继续压。

## 本轮选择

- 增加 `passageCompactLabels`，只缩短静态标签；保留 session log / authoritative / fetch-by-key 等语义，不删除任何回查指针或披露内容；
- `controlPreviewChars` 120→80；
- `evidenceIndexHardRows` 4→3；
- `evidenceIndexLabelChars` 24→16；
- 保持 `payloadWorkingsetFiles=3`，不采用之前测过的 files=1；
- 不新增语义过滤，不删除 State/归档透明度行。
