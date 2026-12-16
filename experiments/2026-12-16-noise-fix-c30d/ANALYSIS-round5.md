# 降噪分析（第五轮）：A4 的剩余项

分析对象：`round4-final/new-checkpoint.md`（A4）。

基线：3,532 字符 / 4,538 字节；约 1,331 噪音 / 2,201 有效，噪音占比约 37.7%，噪音/有效约 0.60:1。

## 剩余噪音

| 类别 | 约字符 |
| --- | ---: |
| 结构/包装残差 | 724 |
| Evidence index（3 条，label 16） | 212 |
| 归档提示 | 153 |
| req#2 预览 | 130 |
| State 披露 | 112 |

## 候选

1. **Latest 精确重复**：最新请求行与需求 #10 完全重复；可新增 `passageLatestDedupe`，只有 exact 相等时隐藏 banner。它是重复内容，同时也是 salience 行，需观察取舍。
2. **压缩归档/取代提示**：`passageCompactNotes` 保留归档数量、superseded 数量和 journal 指针，把 153 字符提示压到约 100 字符。
3. **Evidence index 2 条**：hardRows 3→2，减少回查入口；risk 比上轮更大。
4. **标签 12**：`evidenceIndexLabelChars` 的下限是 16；本轮实测 12 会被配置校验拒绝并回退到默认 48，输出反而变大，因此不采用。
5. **预览降到 80 以下**：`controlPreviewChars` 下限当前为 80；低于它会被拒绝。若进一步压，需要修改下限并接受信息损失。

## 本轮不做

- 不删除 Latest banner 作为默认行为（salience 仍重要；保留为 opt-in 实验）；
- 不把 Evidence index 行数压到 2 作为默认公开策略，只做 profile A/B；
- 不继续削弱来源/权威性标签。
