# 第四轮降噪 A/B：静态标签 / 预览 / 索引条数

## 方法

- 基线 A3：`round3-final/new-checkpoint.md`（3,677 字符 / 4,703 字节）。
- 复用同一份 `final/model-answer.txt`，未重新调用 API。
- 完整测试：**467 项全部通过**。
- 新增配置 `passageCompactLabels`，只缩短静态标签；保留 session log、authoritative、fetch-by-key 等含义。

```yaml
payloadWorkingsetBodies: current
payloadWorkingsetFiles: 3
controlPreviewMaxBytes: 1200
controlPreviewChars: 80
evidenceIndexCompact: true
evidenceIndexRows: 6
evidenceIndexLabelChars: 16
evidenceIndexHardRows: 3
omittedTopics: false
errorPinActionable: true
passageCompactLabels: true
```

## 增量结果

| 变体 | 字符 | 字节 | 相对 A3 字符 | 主要效果 |
| --- | ---: | ---: | ---: | --- |
| A3 基线 | 3,677 | 4,703 | — | — |
| `passageCompactLabels=true` | 3,649 | 4,675 | −28 | 标签变短，正文/披露不变 |
| `controlPreviewChars=80` | 3,637 | 4,661 | −40 | req#2 预览块 169 → 130 字符 |
| `evidenceIndexHardRows=3` | 3,624 | 4,648 | −53 | Evidence index 4 → 3 条 |
| `evidenceIndexLabelChars=16` | 3,645 | 4,655 | −32 | 标签更短，条目数不变 |
| **A4 组合** | **3,532** | **4,538** | **−145** | 以上全部生效 |

## 噪音指标

| 指标 | A3 | A4 |
| --- | ---: | ---: |
| 文件字符 | 3,677 | 3,532 |
| 文件字节 | 4,703 | 4,538 |
| 噪音字符（近似） | 1,467 | 约 1,331 |
| 有效字符（近似） | 2,210 | 约 2,201 |
| 噪音/有效 | 0.66 : 1 | 约 0.60 : 1 |
| 噪音/总共 | 39.9% | 约 37.7% |

说明：A4 的 `passageCompactLabels` 缩短了静态标签，按上一轮口径这些标签计入结构噪音；有效正文不变，但 “Latest request” 标签缩短会影响表观有效字符约 9 字符，因此噪音/有效口径存在约 9 字符边界差异。分段正文、State 和 Ledger 条目不变。

相对旧 B：A4 文件字节从 10,546 降到 4,538（**−57.0%**），字符从 8,857 降到 3,532（**−60.1%**）。

## 关键结论

1. `passageCompactLabels` 在保留来源、权威性和按 key 获取含义的前提下，只省 28 字符；这是为了不删除透明度信息而放弃了更激进的 88 字符版本。
2. `evidenceIndexHardRows=3` 与 16 字符标签继续缩小索引，但回查入口从 4 条降到 3 条；属于产品取舍。
3. 预览 80 字符仍保留错误头部结构和 `read_history #7714` 指针。
4. A4 未采用 `files=1`；保留 3 个文件条目。

## A4 剩余噪音

约 1,331 字符：结构/包装约 724（其中 DSH wrapper 344 不可控）、Evidence index 约 212、归档提示 153、req#2 预览 130、State 截断披露 112。

## 文件

- A3 基线：`round3-final/new-checkpoint.md`
- A4 最终：`round4-final/new-checkpoint.md`
- 增量变体：`round4-labels/`、`round4-preview80/`、`round4-index3/`、`round4-label16/`
