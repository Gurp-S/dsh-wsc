# WSC 开关复测证据表（7 样本多轮）

日期：2026-12-16
方法：同一份会话压缩前上下文 + 同一份模型答案，只翻一个开关，7 个不同任务类型样本各跑一次。
基线：A5 配置（c30d 3436 / lognoisy 6969 / long40 9915 / constraint 10210 / feature 10277 / refactor 6897 / bugfix 5406）。
全关组（对照）：7861 / 10242 / 10844 / 11796 / 12485 / 8223 / 7629。

## 逐项复测结果（字符数，未注明的样本为基线值）

### 1. passageCompactLabels
- 关掉后 7/7 全部 +28（3464/6997/9943/10238/10305/6925/5434）。
- **结论：稳定正收益（+28×7）。→ 可默认开、删开关。**

### 2. passageCompactNotes
- 关掉后 7/7 全部 +52（3488/7021/9929/10262/10329/6949/5458）。
- **结论：稳定正收益（+52×7）。→ 可默认开、删开关。**

### 3. passageLatestDedupe
- 打开后 **7/7 全部减小**：c30d −42、lognoisy −286、long40 −161、constraint −174、feature −174、refactor −286、bugfix −86。
- **结论：此前 round5 只用 c30d 单样本因 salience 否掉；7 样本显示多数样本省 100–286 字符。属"小样本误判"，需重新评估。**
- 但代价：隐藏最新请求 banner（salience）。这是产品取舍，不是纯机械收益。

### 4. omittedTopics
- 打开后 7/7 **增大** +47~+79（3515/7036/9990/10285/10343/6974/5453）。
- **结论：它不是降噪开关，是"加主题词"的透明度开关，会增大体积。目的是可判断性，不参与降噪。**

### 5. evidenceIndexHardRows=2（关掉=0）
- 关掉后 7/7 **增大**：+179~+213。
- **结论：稳定正收益。→ 保留（但它是"删 kind 回查入口"的取舍，见 ADR）。**

### 6. evidenceIndexCompact
- 关掉后 7/7 **增大**：c30d +213、lognoisy +126、long40 +34、constraint +64、feature +53、refactor +105、bugfix +135。
- **结论：稳定正收益。→ 可默认开、删开关。**

### 7. errorPinActionable
- 关掉后：c30d +225、constraint +225，**其余 5 样本 0 差异**（6969/9915/10277/6897/5406 不变）。
- **结论：只在"有未解决错误"的样本有效（2/7），非普遍。属场景相关，非稳定收益。**

### 8. payloadWorkingsetBodies=all（关掉 current）
- 7 个中 6 个大幅增大（c30d +1864、lognoisy +1791、long40 +926、feature +1022、refactor +366、bugfix +937）；
- **constraint 反向 −210**（bodies=all 更小）——异常，需查（可能是长正文被 cap 截断导致的假象）。
- **结论：6/7 正收益，1 个反向异常待查。倾向保留 current，但必须先解释 constraint 异常。**

### 9. payloadWorkingsetFiles=6（关掉 =3）
- 6 个增大（c30d +435、long40 +251、constraint +531、feature +494、bugfix +1144），lognoisy/refactor 0 差异（样本内文件数不足 6）。
- **结论：有收益但不普遍（文件多的样本才触发）。**

### 10. 其余未验证开关
`passageHead`、`payloadStateNarrative`、`payloadBackfill`、`extractDelta`、`requirementBoard`、`closureRule`、`progressBoard`、`openCategories`、`checkSummary`、`docStructure`、`requirementTargets`、`ledgerScope`、`modelNext` —— 本次复测未覆盖，需单独测。

## 初步分流

| 开关 | 7 样本表现 | 分流 |
|---|---|---|
| passageCompactLabels | +28 × 7 | 默认开 + 删开关 |
| passageCompactNotes | +52 × 7 | 默认开 + 删开关 |
| evidenceIndexCompact | +34~+213 × 7 | 默认开 + 删开关 |
| evidenceIndexHardRows | +179~+213 × 7 | 保留（取舍型） |
| passageLatestDedupe | −42~−286 × 7 | 需重评（salience 取舍） |
| errorPinActionable | +225 × 2，0 × 5 | 场景相关，不删不默认 |
| omittedTopics | +47~+79（增大） | 非降噪开关，保留 opt-in |
| payloadWorkingsetBodies | +366~+1864 × 6，−210 × 1 | 查 constraint 异常后再定 |
| payloadWorkingsetFiles | +114~+1144 × 5，0 × 2 | 保留（场景相关） |
| 其余 13 个 | 未测 | 待测 |
