# 第五轮降噪 A/B：Latest 去重 / 归档提示 / 索引条数

## 方法

- 基线 A4：`round4-final/new-checkpoint.md`（3,532 字符 / 4,538 字节）。
- 复用同一份 `final/model-answer.txt`，未重新调用 API。
- A5 最终采用安全组合：压缩归档提示 + Evidence index 2 条；开启 compact labels；不启用 Latest 去重。
- 完整测试：**469 项全部通过**。

```yaml
payloadWorkingsetBodies: current
payloadWorkingsetFiles: 3
controlPreviewMaxBytes: 1200
controlPreviewChars: 80
evidenceIndexCompact: true
evidenceIndexRows: 6
evidenceIndexLabelChars: 16
evidenceIndexHardRows: 2
omittedTopics: false
errorPinActionable: true
passageCompactLabels: true
passageCompactNotes: true
passageLatestDedupe: false
```

## 增量结果

| 变体 | 字符 | 字节 | 相对 A4 字符 | 主要效果 |
| --- | ---: | ---: | ---: | --- |
| A4 基线 | 3,532 | 4,538 | — | — |
| `passageLatestDedupe=true` | 3,490 | 4,458 | −42 | 隐藏与需求 #10 完全相同的最新请求 banner |
| `passageCompactNotes=true` | 3,480 | 4,486 | −52 | 归档 + superseded 提示 153 → 101 字符 |
| `evidenceIndexHardRows=2` | 3,488 | 4,492 | −44 | Evidence index 3 → 2 条 |
| **A5 安全组合** | **3,436** | **4,440** | **−96** | 归档提示 + 2 条索引 |
| A5 激进组合（再加 Latest 去重） | 3,394 | 4,360 | −138 | 总量更小，但不采用 Latest 去重 |

`evidenceIndexLabelChars=12` 不在有效范围：下限是 16，配置 12 会回退到默认 48，反而增大索引，因此没有作为有效变体采用。

## 噪音指标

| 指标 | A4 | A5 安全组合 |
| --- | ---: | ---: |
| 文件字符 | 3,532 | 3,436 |
| 文件字节 | 4,538 | 4,440 |
| 噪音字符（近似） | 1,331 | **1,235** |
| 有效字符（近似） | 2,201 | 2,201 |
| 噪音/有效 | 0.60 : 1 | **0.56 : 1** |
| 噪音/总共 | 37.7% | **35.9%** |

相对旧 B：A5 文件字节从 10,546 降到 4,440（**−57.9%**），字符从 8,857 降到 3,436（**−61.2%**）。

## 结论

1. 压缩归档提示节省 52 字符，并保留归档数量、superseded 数量和 journal 指针。
2. Evidence index 再降到 2 条，节省 44 字符；回查入口进一步减少，需要后续任务验证。
3. Latest 去重节省 42 字符 / 80 字节，但与需求 #10 是完全重复；由于最新请求 banner 同时承担 salience，本轮没有写入 A5 最终配置，保留为显式选项。
4. 当前 A5 剩余噪音约 1,235 字符：结构/包装约 724（宿主 wrapper 344 不可控）、Evidence index 168、req#2 预览 130、归档提示 101、State 披露 112。

## 文件

- A4 基线：`round4-final/new-checkpoint.md`
- A5 最终：`round5-final/new-checkpoint.md`
- A5 激进组合：`round5-all/new-checkpoint.md`
- 增量变体：`round5-latest/`、`round5-notes/`、`round5-index2/`
