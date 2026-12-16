# LLM judge 四条指控的核对结果（c30d 当前版本检查点）

日期：2026-12-16
对象：`experiments/2026-12-16-ab-session-c30d/current-1.2.2-checkpoint.md`（8.4/10）
方法：逐条回原文 + 回源码，判断"描述是否属实"与"建议是否已实现/可行"。

## 结论速览

| # | 指控 | 描述属实? | 建议已存在? | 判定 |
|---|---|---|---|---|
| 1 | 归档不透明 | 半真（无主题词） | **已实现**，只是被配置关掉 | **假的指控** |
| 2 | Working set 无关文件 | **真** | 不存在 | 成立，需新机制 |
| 3 | 过期事实没标注 | **不成立** | 已有回查号 | **误判** |
| 4 | Checks 警告无下文 | **真** | 不存在 | 成立，需新机制 |

## 逐条

### 1. 归档不透明（扣 0.5）——**不成立，是配置问题**

原文（第 56 行）：`84 older ledger entries archived outside current scope; 11 older versions folded; sources in journal.`
原文（第 63 行）：`… 74 further sources are archived without an index slot.`

看起来确实只有计数。但源码里**主题词机制已经实现**：
- `lib/passage.js:86 omittedTopicCounts()` 统计 config/test/history/other 四类
- `lib/passage.js:645/655` 在 `omittedTopics === true` 时渲染成 `(approx 30 config/default, 14 test/verification, 21 historical path, 19 other)`

**关键**：我这次 A5 验证配置里设了 `omittedTopics=false`（`settings-used.json` 可查），所以主题词没输出。**profile 的默认值是 `omittedTopics: true`**（`cordis.patch.yml` 里就是 true）。也就是说：默认生产配置下，judge 建议的"带 top 主题词"**本来就有**。

判定：这条是 judge 看了我关掉该选项的产物，误以为是缺失。**无需改动代码**；把 `omittedTopics` 开回 true 即可。

### 2. Working set 无关文件（扣 0.4）——**成立**

原文：
```
cordis.patch.yml — read #2575 · body omitted (read-only)
package.json — read #2592 · body omitted (read-only)
engine.js — read #2615 · edited #2619 (+1/−1) … · body omitted (stale)
```

前两个是只读、未编辑、与当前压缩任务无关的文件，占了两行。

源码核对：`lib/workingset-v2.js` 只有 `maxFiles`（数量上限）和 `protectEdited`（裁剪时优先保留已编辑项），**没有"只读且未编辑就不进 working set"的过滤**。所以这条属实、建议可行（需要加过滤或相关性排序）。

判定：成立。这是可改的设计改进，非 bug。

### 3. 过期事实没标注（扣 0.4）——**不成立，前提错误**

原文（第 50 行）：`- Context: WSC 版本: @gurp-s/dsh-wsc 1.1.9，运行于 DSH 0.3.0-rc.2 (read_evidence #9323).`

judge 说"现在已经 1.2.1，过期了"。核对：

1. **这个会话（c30d）压缩发生时，WSC 真实版本就是 1.1.9**——已用 session 原文验证（含 "1.1.9"，不含任何 "1.2."）。
2. 检查点服务的是"续作这个会话"，在会话上下文里 1.1.9 是当时的正确事实，不是过期事实。
3. 条目**已带 `(read_evidence #9323)`**——这正是 judge 建议的"as of #9323"的等价物，模型可据此回查确认时间线。

判定：不成立。judge 拿"今天的发布版本"去比"会话当时的事实"，属跨时间点误判。检查点不是给今天的新任务用的。

### 4. Checks 警告无下文（扣 0.3）——**成立**

原文（第 61 行）：`Checks: node_modules/@gurp-s/dsh-wsc/engine.js was edited at #9429 and no later check covers it.`

源码核对：`lib/passage.js:228-231` 只输出 warning 句，**没有任何"建议跑什么"的后续**。

判定：成立。但要注意：这是**机械层**能做的事（引擎知道编辑了 engine.js，可以提示"建议 npm test"）；不过"哪个命令能验证这个文件"有时不是纯机械判断——若文件没有对应测试命令，硬给建议会误导。属于"可做但需谨慎"的改进。

## 汇总

- **真正成立**：第 2 条（Working set 只读无关文件）、第 4 条（Checks 无动作建议）。
- **不成立/误判**：第 1 条（主题词机制已存在，只是本次配置关了）、第 3 条（1.1.9 是会话当时的正确事实，且已带回查号）。
- judge 说"四处改完 8.4→9.5"的估算是**高估**：只有两条成立，且都属设计改进而非缺陷。

## 建议

1. **第 1 条**：无需改代码。把 `omittedTopics` 开回 `true`（profile 默认就是 true），归档行立刻带主题词。
2. **第 2 条**：可加一个"只读且未编辑的文件不计入 working set"的过滤（或按与最新请求的相关性排序）。属 A 系列可选优化，需 A/B 验证。
3. **第 3 条**：不改。已有回查号；若担心时间线，可在条目加"记录于 #N"的措辞，但那是措辞优化，非必要。
4. **第 4 条**：可加"编辑后未被 check 覆盖"的可执行提示，但要限定在"该文件有已知测试命令"的场景，否则不如不提。
