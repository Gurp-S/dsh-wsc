# 降噪分析（第三轮）：A2 的剩余噪音

分析对象：`round2-final/new-checkpoint.md`（A2）。

基线：3,970 字符 / 5,034 字节；按上一轮口径约 1,760 噪音 / 2,210 有效，噪音占比 44.3%，噪音/有效 0.80:1。

## 剩余噪音

| 类别 | 约字符 | 说明 |
| --- | ---: | --- |
| 结构/包装残差 | 739 | 其中 DSH wrapper 约 344 字符不可由插件控制 |
| Evidence index | 449 | 6 条；标签已限 32 字符 |
| 归档账本提示 | 232 | 包含 omittedTopics 分类计数 |
| req#2 预览内容 | 228 | `controlPreviewChars=180` |
| State 中的失效/截断行 | 112 | Not tracked + State row cap |
| Working set 正文、Unresolved error | 0 | 已在上一轮去掉 |

## 候选与边界

1. **Evidence index 硬行数上限**：`evidenceIndexRows` 先保证每种 kind 至少一条，再补配额，所以 4 仍输出 6 条；新增独立 `evidenceIndexHardRows`，在过滤掉 value 行后做绝对切片。属于数量规则，不按相关性筛来源。预计省约 120 字符。
2. **Evidence index 标签 32→24**：纯字符上限，风险是标签可读性下降；预计省几十字符。
3. **`omittedTopics=false`**：已有开关，去掉归档行中的分类计数，保留总数和 superseded 提示。属于透明度取舍。
4. **`controlPreviewChars=120`**：已有开关，进一步缩短旧请求头尾预览；保留 read_history 指针。
5. **`payloadWorkingsetFiles=1`**：已有开关，进一步去掉两条只读路径；按主口径这些路径属于有效信息，因此这是减少上下文而不是单纯降噪，作为激进对照测试。

## 不在本轮做

- 不删除所有 Evidence index 条目；
- 不改每类保底的 retrieval invariant，只用新增的硬上限做 opt-in；
- 不按证据/错误重要性判断；不靠删除可回查指针降噪；
- 保持默认值旧行为，只在 profile 覆盖值里做 A/B。
