# dsh-wsc

> **1.2.8：兼容 DSH 0.4 RC2 的检查点交付。** 在已验证的宿主上，默认不向 WSC 检查点重复附加近期对话；保留显式引用策略。新会话第一次手动压缩时，若能证明最后一轮正常闭合，允许保留尾部为空。建议独立 DSH home/profile 和新会话；未验证旧会话原地升级。


**给 DeepSeek Harness 的长会话压缩保留工作状态和可回查的证据。**

WSC（Work State Compaction）是 DeepSeek Harness 的社区压缩后端，包名 `@gurp-s/dsh-wsc`。它在 `cordis` 预设中接替原生的 `compaction-basic`，把用户要求、工作状态和回查入口整理成一份检查点。继续任务时，可以按事件编号（如 `#19`）回查当时改了什么、跑了什么。

**它能解决什么问题**

例如：代码已经改到第二版，测试却只跑了一个测试替身。上下文里是「修改 `src/flags.py`，加入 `FEATURE_X`」和「测试通过」，模型摘要后可能变成「`src/flags.py` 已修改，测试通过」，之后无法确认它验证的是哪一版代码。WSC 的回执会写进检查点：「`src/flags.py` 已修改（#2）；测试 #81 通过，但 #81 只验证 synthetic suite，不验证 `src/flags.py`」，并把这条检查标成 `unknown`；检查点只剩一句「测试通过」时，也可以按 #81 通过 `read_history` 取回当时的原始命令和输出，确认它覆盖了哪些文件，避免把没验证过的改动当成已验证。

[安装与试用](#安装与试用) · [检查点格式](https://github.com/Gurp-S/dsh-wsc/blob/main/docs/checkpoint-format.md) · [评测场景与运行说明](https://github.com/Gurp-S/dsh-wsc/blob/main/experiments/README.md) · [设计取舍](https://github.com/Gurp-S/dsh-wsc/blob/main/docs/design-notes.md) · [反馈](https://github.com/Gurp-S/dsh-wsc/issues)

**具体的机制图：**

![WSC 从会话事件生成检查点，并按序号回查相关证据](https://raw.githubusercontent.com/Gurp-S/dsh-wsc/main/docs/assets/compaction-flow.gif?v=2)

## 与 DSH 原生压缩的对照

### 同端点对照（2026-12-31）

WSC 1.2.8 与评测当日最新的 DSH 原生压缩 `@deepseek-ai/dsh-compaction-basic@0.4.0-rc.2` 使用相同的任务历史、工作区和评分器。每局压缩一次，再用最多 10 步继续任务；WSC 可以调用 `read_history`。

| 指标 | WSC 1.2.8 | DSH 原生压缩 |
| --- | ---: | ---: |
| 主表 40 局正确 | **36/40** | 35/40 |
| A 集 16 局正确 | **16/16** | 16/16 |
| B 集 16 局正确 | **11/16** | 5/16 |
| 合计 72 局 | **63/72** | 56/72 |
| 工具结果（另 8 局） | 8/8 | 8/8 |

每个题目、每次重复只取首次双方均有评分的配对。结果来自首轮及三批补测；补测调整了工具错误回执，不是同一协议下单轮跑出的胜率。

首轮双方都发布检查点的 78 对样本中，平均检查点为 **3,121 / 11,979 字节**（WSC / 原生），按宿主估算的上下文回收率分别为 **77.80% / 24.20%**。首轮每臂 80 局的已知用量参考费分别为 **¥1.6136 / ¥1.3635**；部分重试没有用量，不是实际账单。

### 同题反事实集（A/B）

A、B 两集各 8 题，每题 2 次。题目、后续任务和评分标准不变，只改变压缩前的历史：A 集隐去部分旧配置和决策线索，B 集将关键事实放进工具输出。

## 附带的上下文治理

除了生成检查点，WSC 还在工具结果进入请求历史之前做一层确定性的上下文治理，让历史更短、更稳，同时不丢原文。

| 机制 | 触发条件 | 做什么 | 保留什么 |
| --- | --- | --- | --- |
| 重复读取折叠 | 同一路径再次读取，且内容哈希不变 | 替换成「与第 N 次读取相同」的指针 | 文件一改就重新展开 |
| 完全相同结果折叠 | 任意工具结果与之前某次完全一致 | 折叠成指向之前结果的指针 | 只处理全等 |
| 相同失败折叠 | shell 失败输出按行归一化（ANSI、地址、UUID、耗时、行号、百分比）后整段相同 | 折叠成之前的失败 | 只折叠完全相同的失败集合 |
| 命令族摘要 | pytest、`npm test`、`node --test`、tsc、常用 git 命令；shell 输出 1000 字符起介入 | 整理成结构化摘要 | pytest 保留失败与汇总；tsc 保留全部 `error TS`；`git diff` 原文透传 |
| 噪声行清理 | 进度条、计时、纯空行 | 删除无信息行 | 只删无信息行 |
| 重复堆叠折叠 | 连续 6 行及以上完全相同 | 折叠成 `×N` | 少于 6 行不动 |
| diff 摘要 | 大补丁 | 只保留文件与增删统计 | 需要逐行时从外置存储取原文 |
| JSON 结构摘要 | 大 JSON | 只保留键结构 | 需要字段值时从外置存储取原文 |
| 头尾截断 | 超出预算的日志；shell 保留头 4000 / 尾 1500 字符，非 shell 800 / 300 | 保留头尾，从被丢弃的中段救回错误段 | 尾部已有错误时不重复摘录 |
| 运行边界 | 仅成功的工具结果；文本长度 1200–200000 字符 | 先把原文写入外置存储，再改写展示内容 | 没有外置存储或写入失败时保持原文（fail-open） |
| 压缩后重置 | 每次压缩完成 | 重新开始记录重复读取 | 不把压缩前的去重判断带进新上下文 |
| 大结果回查 | 被折叠或截断的内容 | 检查点只带摘要和入口，原文留在外置存储 | 可按事件编号或结果 ID 用 `read_history` 取回 |

这些变换都是确定性的，不调用模型，也不改写失败结果。[简化工具输出的方法](https://github.com/Gurp-S/dsh-wsc/blob/main/docs/denoise.md) · [设计取舍](https://github.com/Gurp-S/dsh-wsc/blob/main/docs/design-notes.md)

## 安装与试用

以下步骤仅用于独立的新 DSH home/profile 和新会话。已有安装请先关闭旧实例并完整备份原 DSH home（含配置、会话、journal、evidence）；不要在旧 profile 运行安装或更新，不要将新旧实例指向同一份数据。旧会话请保留原安装、锁文件及原插件版本。

在新 profile 的配置目录（含自己的 package.json 和 node_modules）运行：

```bash
npm install --save-exact @gurp-s/dsh-wsc@1.2.8
```

然后把以下内容加到该配置目录的 cordis 预设补丁中，启用 WSC 并停用原生压缩。安装或改动配置后重启 DSH。 [最小配置](https://github.com/Gurp-S/dsh-wsc/blob/main/profiles/default.cordis.patch.yml) · [Desktop 配置示例](https://github.com/Gurp-S/dsh-wsc/blob/main/profiles/README.md)

```yaml
- id: wsc-config
  name: "@gurp-s/dsh-wsc"
  config:
    mode: active

- id: compaction-basic
  disabled: true

- insert:
    - id: wsc-engine
      name: "@gurp-s/dsh-wsc/engine"
```

- **确认生效**。在已有一段历史的会话中，可以让助手调用 `compact_context` 请求压缩。DSH 会在下一次模型请求前处理。压缩完成后，可以在会话的 `compaction/summary` 事件里看到 WSC 检查点。
- **恢复原生压缩**。移除 WSC 的配置，恢复预设原先的 `compaction-basic` 配置，再重新加载 DSH 配置。
- **模型用量**。WSC 沿用当前会话的模型配置，整理历史记录会额外调用模型。 [日志位置与用量统计](https://github.com/Gurp-S/dsh-wsc/blob/main/experiments/README.md)

## 检查点是什么样

例如，用户要求把导出的日期统一成 ISO 格式、单页最多 50 条，并保留 API 字段名。继续任务时遇到一句「测试通过」，助手可以按检查点里的编号回查是哪次测试。测试覆盖哪些文件和改动，以原始命令和结果为准。

```text
用户要求（原话）
1. "导出的日期统一成 ISO 格式，单页最多 50 条，别改字段名"

当前记录
- 保留 API 字段名。
- 单页上限设为 50。
- src/export.py 的日期输出为 ISO 格式（YYYY-MM-DD）。

修改与检查
- #24 修改了 src/export.py。
- #25 运行 pytest，报告 3 项检查通过。
- #26 修改了 tests/test_export.py。

回查入口
- 使用 read_history 查看 #24 的原始修改记录。
```

`read_history` 可以按编号查看历史消息，也可以带 `query` 查找；当序号指向被折叠或截断的原始记录时，会一并返回精确字节和 sha256 校验值。上面是简化的中文示例。实际检查点还可能包含最新请求、最近修改和工具返回的数值。 [检查点格式与回查方法](https://github.com/Gurp-S/dsh-wsc/blob/main/docs/checkpoint-format.md)

自动连续压缩按原生会话历史边界验证授权；旧检查点的创建序号可能晚于被选中的原始事件，但仅在其原生替换记录、来源和已确认发布回执均可验证时，允许继承该检查点。无法验证的记录仍拒绝压缩，不扩大授权范围。

## 压缩如何工作

1. **选取历史。** WSC 根据上下文用量决定压缩哪段历史，让每次工具调用和它的结果保持成对。默认最多使用 `512000` tokens 的上下文容量，模型的可用容量更小时以模型为准。默认用到容量的 `80%` 会提醒模型找自然断点压缩，`85%` 强制压缩。模型主动请求压缩时，如果预计腾不出至少 `15%` 的空间，这次请求可以跳过。
2. **整理要点。** WSC 为这段历史的消息编号，让模型结合已有记录提出新增或修正的要点。通常调用模型一次并要求只输出 JSON；历史太长时分段处理。返回不是 JSON 对象时会重试一次并附纠偏说明；若重试后仍是工具调用转录，则放弃本次压缩（不发布检查点、不回退分段）。WSC 会检查引用，以及部分名称和数值能否在原文中找到，并记录未通过的条目。
3. **生成检查点。** `lib/passage.js` 按固定顺序展示用户要求、当前记录、工作状态和回查入口。相同的用户请求只展示一次，部分旧值会从当前记录中收起。空间不足时，先缩减回查入口、工具返回的数值和当前记录。工作状态标为「未验证」。

去重与截断在工具结果进入请求历史之前完成，具体规则见[附带的上下文治理](#附带的上下文治理)。

## 开发与验证

```bash
npm test
```

- [`index.js`](https://github.com/Gurp-S/dsh-wsc/blob/main/index.js)、[`engine.js`](https://github.com/Gurp-S/dsh-wsc/blob/main/engine.js)、[`client.js`](https://github.com/Gurp-S/dsh-wsc/blob/main/client.js) 对应配置、压缩后端和设置页。
- [`lib/`](https://github.com/Gurp-S/dsh-wsc/tree/main/lib) 包含整理历史、生成检查点和回查原文的代码。
- [`profiles/`](https://github.com/Gurp-S/dsh-wsc/tree/main/profiles) 提供安装配置示例。
- [`tests/`](https://github.com/Gurp-S/dsh-wsc/tree/main/tests) 包含可离线运行的测试。
- [`experiments/`](https://github.com/Gurp-S/dsh-wsc/tree/main/experiments) 包含评测脚本、场景和实验记录。

许可证为 [MIT](https://github.com/Gurp-S/dsh-wsc/blob/main/LICENSE)。
