# 第二轮降噪 A/B：Working set / Evidence index / 预览 / 错误门槛

## 方法

- 基线 A1：`final/new-checkpoint.md`（5,406 字符 / 6,508 字节）。
- A2：同一会话、同 158 条 region 消息、同压缩前上下文；**复用 A1 的同一份最终 `model-answer.txt`**，只改变渲染选项。因此本轮差额不包含模型效果。
- 本轮没有新调用 API。A1 的答案来自少用 key 的 `D-deepseek-flash`，响应 model 为 `deepseek-flash`。
- 完整测试：**466 项全部通过**。
- A2 生效配置：

```yaml
payloadWorkingsetBodies: current
payloadWorkingsetFiles: 3
controlPreviewMaxBytes: 1200
controlPreviewChars: 180
evidenceIndexCompact: true
evidenceIndexRows: 6
evidenceIndexLabelChars: 32
errorPinActionable: true
```

## 总结果

| 指标 | 基线 A1 | A2 | 变化 |
| --- | ---: | ---: | ---: |
| 文件字符 | 5,406 | **3,970** | **−1,436（−26.6%）** |
| 文件字节 | 6,508 | **5,034** | **−1,474（−22.6%）** |
| 噪音字符 | 2,787 | **1,760** | **−1,027（−36.9%）** |
| 有效字符 | 2,619 | 2,210 | −409 |
| 噪音 / 有效 | 1.06 : 1 | **0.80 : 1** | — |
| 噪音 / 总共 | 51.6% | **44.3%** | −7.3 个百分点 |

对比旧基线 B（1.1.9 样本）：A2 从 B 的 10,546 字节 / 8,857 字符降到 5,034 字节 / 3,970 字符，字节 **−52.3%**、字符 **−55.2%**；噪音/有效从 2.72:1 降到约 0.80:1。

如果把 A2 剩下的 2 条只读路径条目（cordis.yml、package.json，共 227 字符）也算作噪音，则 A2 约 **1,987 噪音 / 1,983 有效**，噪音占比约 50.0%，比例约 1.00:1；仍比 A1 的保守结果 59.5% 低。

## 增量拆分

所有增量均基于同一份 A1 模型答案，逐项只改一个设置：

| 变体 | 文件字符 | 文件字节 | 相对 A1 字符 | 主要变化 |
| --- | ---: | ---: | ---: | --- |
| A1 基线 | 5,406 | 6,508 | — | — |
| `bodies=current` | 4,830 | 5,929 | −576 | 去掉 engine.js 的陈旧正文 |
| `workingsetFiles=3` | 4,971 | 6,064 | −435 | 去掉 3 条只读路径条目 |
| `evidenceIndexLabelChars=32` | 5,326 | 6,402 | −80 | 标签从 48 字符缩到 32；**条目仍为 6 条** |
| `controlPreviewChars=180` | 5,286 | 6,388 | −120 | req#2 预览从 300 字符缩到 180 |
| `errorPinActionable=true` | 5,181 | 6,283 | −225 | 去掉无 command/无 file:line 的 Unresolved error |
| **组合 A2** | **3,970** | **5,034** | **−1,436** | 以上全部生效；各项近似相加 |

结构性降幅：

- Working set 字节：1,520 → **497**；条目 6 → 3；无正文条目 5 → 3（2 个只读 + 1 个 stale）；engine.js 正文省略并保留 edit delta。
- Evidence index 字节：611 → **505**；条目 6 → 6。
- User requirements 中的 req#2 预览：339 → **228** 字符。
- Unresolved error：224 → **0** 字符。
- State 和 Ledger 与 A1 完全一致，变化只在渲染。

## 本轮发现

1. **`evidenceIndexRows=4` 没有减少条目。** `historyIndex` 先按 `KIND_ORDER` 给每种存在的 kind 保底一条，再按配额补行；本样本有 6 种 kind，所以 limit=4 仍返回 6 行。真正的索引收益来自 `evidenceIndexLabelChars=32` 的 80 字符。若要让 4 行生效，需要新增“硬上限”设置或改变“每类至少一条”的既有 invariant；本轮没有擅自改变。
2. **陈旧正文策略成立。** `bodies=current` 去掉了 read 后被 edit 的 engine.js 正文 599 字符，同时保留 exact edit delta；A2 里该文件只显示头部和 delta，不再显示过期正文。
3. **只读路径数量影响明显。** `payloadWorkingsetFiles=3` 去掉 3 条新增只读路径，约 435 字符；这是纯条数规则，没有按文件名/类型/相关性筛选。
4. **错误门槛是结构性 opt-in。** `errorPinActionable=true` 删除“无 command 且无 file:line”的未解决错误；本样本省 225 字符。它不判断错误重要性，但可能隐藏真实错误，建议先作为 profile 选项而非默认。
5. **预览 180 字符仍保留可读性。** req#2 仍能看出旧报错的头部结构，并保留 `read_history #7714` 指针。

## 当前剩余噪音（A2）

按上一轮口径，A2 剩余约 1,760 字符噪音：

- 结构/包装残差约 739（DSH wrapper 约 344 不可控）；
- Evidence index 约 449；
- 归档计数行 232；
- req#2 预览内容 228；
- State 中的 Not tracked / State row cap 约 112；
- Working set 正文和 Unresolved error 均为 0。

## 结论与建议

- 第二轮降噪在**同一模型答案**下把文件字符再降 26.6%、字节再降 22.6%，总噪音占比从 51.6% 降到 44.3%（保守约 50.0%）。
- 推荐 profile 采用上面的 A2 配置；`evidenceIndexRows` 可以保持 6（4 在现有 invariant 下是 no-op），不要为了数字把现有每类保底机制直接改掉。
- 代码默认值仍保持旧行为；本轮没有新调用模型，模型效果不可归因于本轮。
- 仍需多样本确认 `payloadWorkingsetFiles=3`、`errorPinActionable=true` 对续作质量的影响；尤其是只读分析任务和未知错误排查。

## 文件

- A1 基线：`final/new-checkpoint.md`
- A2 最终：`round2-final/new-checkpoint.md`、`round2-final/telemetry.json`
- A2 组合测试：`round2-all/new-checkpoint.md`
- 增量变体：`round2-bodies/`、`round2-files/`、`round2-index/`、`round2-preview/`、`round2-error/`
