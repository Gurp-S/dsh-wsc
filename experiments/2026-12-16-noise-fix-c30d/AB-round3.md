# 第三轮降噪 A/B：硬行数 / 标签 / 归档提示 / 预览

## 方法

- 基线 A2：`round2-final/new-checkpoint.md`（3,970 字符 / 5,034 字节）。
- 本轮复用 A1/A2 的同一份 `final/model-answer.txt`，没有重新调用 API；差额全部来自渲染设置。
- 完整测试：**466 项全部通过**。
- A3 最终采用“安全组合”：Bodies current、Working set files=3、label 24、硬行数 4、关闭归档分类计数、预览 120。
- 另测 `payloadWorkingsetFiles=1` 作为激进对照，但不作为最终推荐。

```yaml
payloadWorkingsetBodies: current
payloadWorkingsetFiles: 3
controlPreviewMaxBytes: 1200
controlPreviewChars: 120
evidenceIndexCompact: true
evidenceIndexRows: 6
evidenceIndexLabelChars: 24
evidenceIndexHardRows: 4
omittedTopics: false
errorPinActionable: true
```

## 增量结果

每项都基于 A2 同一份模型答案，单变量运行：

| 变体 | 字符 | 字节 | 相对 A2 字符 | 主要效果 |
| --- | ---: | ---: | ---: | --- |
| A2 基线 | 3,970 | 5,034 | — | — |
| `evidenceIndexHardRows=4` | 3,848 | 4,908 | −122 | 索引 6 → 4 条，index 505 → 379 字节 |
| `evidenceIndexLabelChars=24` | 3,922 | 4,970 | −48 | 标签进一步缩短；条目仍 6 |
| `omittedTopics=false` | 3,891 | 4,955 | −79 | 归档行 232 → 153 字符 |
| `controlPreviewChars=120` | 3,910 | 4,956 | −60 | 预览块 228 → 169 字符 |
| `workingsetFiles=1` | 3,741 | 4,799 | −229 | Working set 3 → 1 条，删掉 2 条只读路径 |
| **A3 安全组合**（不含 files=1） | **3,677** | **4,703** | **−293** | 索引 4 条、标签 24、归档 153、预览 169 |
| A3 激进组合（含 files=1） | 3,448 | 4,468 | −522 | 总量最小，但删掉 2 条有效路径 |

## 噪音指标

| 指标 | A2 | A3 安全组合 | A3 激进组合 |
| --- | ---: | ---: | ---: |
| 文件字符 | 3,970 | 3,677 | 3,448 |
| 文件字节 | 5,034 | 4,703 | 4,468 |
| 噪音字符 | 1,760 | **1,467** | 1,465 |
| 有效字符 | 2,210 | **2,210** | 1,983 |
| 噪音/有效 | 0.80 : 1 | **0.66 : 1** | 0.74 : 1 |
| 噪音/总共 | 44.3% | **39.9%** | 42.5% |

相对旧 B（1.1.9：10,546 字节 / 8,857 字符），A3 安全组合字节 **−55.4%**、字符 **−58.5%**；噪音/有效从 2.72:1 降到约 0.66:1。

## 关键结论

1. **硬行数上限有效。** `evidenceIndexHardRows` 是在 `historyIndex` 结果过滤掉 value 行后的绝对切片，独立于 `evidenceIndexRows` 的“每类保底”配额；本轮 4 条生效，索引 505 → 379 字节。风险是少了两条回查入口。
2. **`files=1` 不是纯降噪。** 它省 229 字符，但删掉的两条只读路径在上一轮主口径中算有效路径，因此有效字符从 2,210降到1,983，噪音占比反而从 39.9% 升到 42.5%。最终保留 `files=3`，激进组合另存。
3. **关闭 `omittedTopics` 只去掉分类计数。** 归档行从 232 降到 153 字符，仍保留总数和 superseded 提示；这是透明度取舍。
4. **A3 的 State 与 Ledger 条目和 A2 完全一致**；Ledger 末尾的归档提示按预期从 232 字符缩到 153 字符，其他变化都在需求预览、Working set 路径选择、索引和归档提示。
5. A3 剩余噪音约 1,467 字符：结构/包装约 738（其中宿主 wrapper 约 344 不可控）、Evidence index 295、req#2 预览 169、归档提示 153、State 截断披露 112。

## 文件

- A2 基线：`round2-final/new-checkpoint.md`
- A3 最终：`round3-final/new-checkpoint.md`
- A3 激进组合：`round3-all/new-checkpoint.md`
- 增量变体：`round3-index-hard/`、`round3-index-label24/`、`round3-archive/`、`round3-preview/`、`round3-files/`
