# 安装示例

- `desktop.cordis.patch.yml`：一个完整的 desktop profile 示例（provider、模型、
  预设花名册与 WSC 接线）。内部地址与模型名需要按你的部署替换。
- `desktop.package.json`：profile 包描述，`@gurp-s/dsh-wsc` 用 `link:` 指向本仓库。
- `default.cordis.patch.yml`：最小接线，只开 `mode: active`，其余取 v3r 默认值。

压缩后端在 `cordis` preset 里替换 `compaction-basic`；`wsc-config` 是宿主面策略
服务，引擎在 `wsc-engine` 里读取。

`mode: off` 关闭 WSC 的自动压力检查；`shadow` 记录上下文压力，不生成 WSC 自动检查点。达到强制阈值且有可压缩区时，DSH 仍可生成原生摘要、改写上下文并产生模型费用。手动 `/compact` 不受这两种自动模式限制，仍由 WSC 处理。
