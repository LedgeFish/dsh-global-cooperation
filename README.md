# 全局协作（含全局记忆）· dsh-global-cooperation

DSH（DeepSeek Harness）插件：在保留每个会话自身上下文的同时，为多个工作区和会话提供**全局共享记忆**、**跨会话 / 跨工作区协作**、等待与取消提醒，以及**回收站**。

- 包名：`dsh-global-cooperation`
- 版本：`0.2.0`
- 许可证：MIT（见 [LICENSE](LICENSE)）
- 仓库地址：<https://github.com/LedgeFish/dsh-global-cooperation>

## 功能

- **全局记忆**：全局项目、全局印象，以及每个工作区独立的结论、项目阶段总览和改动队列；支持原生确认卡提议记忆，由主人点击后才写入，也可在页面直接编辑。
- **跨会话协作**：主会话之间可以发出协作请求，支持同工作区、经主人授权的跨工作区请求、授权确认、等待、停止、进度/结果回复和 TTL 过期。
- **等待取消提醒**：请求或回复在等待对侧空闲时被停止，会对未送达的一侧留下一次提醒；提醒在目标会话下次加载或下一轮时出现。
- **回收站**：把已归档会话的日志与投影缓存移入插件隔离区，支持按工作区查看、二次确认删除和无产物的归档登记清理。
- **原生确认卡**：记忆写入建议与跨工作区协作请求都通过 DSH 原生 Action Card 由主人点击确认，不替主人做决定。

## 兼容性

- 目标环境：DSH Desktop `0.4.0-rc.1`。`engines.dsh` 为 `^0.4.0-rc.1`，`engines.node` 为 `>=22.0.0`。
- `peerDependencies`：`@deepseek-ai/dsh-llm` 与 `@deepseek-ai/dsh-tools` 为 `^0.4.0-rc.1`，`@deepseek-ai/cordis` 为 `>=4.0.0`（均为可选 peer）。
- 纯 Host / Client JavaScript，**无构建步骤**，无需安装依赖或编译源码。
- 只面向普通主会话提供工具与注入；`origin=subagent` 的子会话被拒绝。

## 安装

1. 打开 DSH Desktop 的**插件管理器**（侧栏「插件」入口或设置中的插件管理页）。
2. 选择安装来源：填写本项目的 GitHub 仓库地址（`https://github.com/LedgeFish/dsh-global-cooperation`），或在「本地目录」中选择已克隆 / 下载解压的**本包根目录**（包含 `package.json` 的目录）。
3. 安装并启用 `dsh-global-cooperation`。如界面提供重载 / 刷新，请按提示重载插件并刷新页面。
4. 侧栏出现 **全局协作** 入口，即安装成功。首次打开无需额外配置。

插件管理器会自动处理 profile 依赖与 bundle 注册；不需要手动修改 profile 的 `package.json` 或 `node_modules`。

## 页面与入口

侧栏 **全局协作** 页面顶部提供三个 banner / 标签入口：

- **全局记忆**：查看全局项目、全局印象与当前工作区记忆；管理项目阶段总览；编辑 / 新增 / 删除结论；为当前工作区打开或关闭共享与协作开关。
- **跨会话日志**：按状态筛选当前会话参与的协作线程（待确认 / 进行中 / 已完成 / 失败 / 已取消 / 已过期），查看线程详情与事件、同意或拒绝待确认请求、取消自己发起的线程、重试确认超时请求，并查看等待取消提醒。
- **回收站**：按工作区筛选已归档会话，查看回收站项目并二次确认删除；只有归档登记、已无日志产物的项目显示为「归档但无产物」，确认后只摘除登记并写入审计，不移动文件。

另外提供：

- `global_memory_proposal` 原生确认卡：模型提议最多 4 条记忆，点「记住」才写入，点「暂不」不写入；卡片只负责确认边界，写入前仍重新校验权限与字数。
- `global_collab_confirm` 原生确认卡：展示请求标题、说明、目标、主人原话、待确认原因与截止时间，提供「同意发送」「拒绝」「暂不需要」。
- `global-memory` 技能与 `/memory` 命令：`/memory` 查看当前记忆简报，`/memory organize` 让当前会话提出合并 / 改写建议。记忆写入用 `global_memory_save`，主动提议走确认卡。

## 9 个模型工具

| 工具 | 用途 |
|---|---|
| `global_memory_list` | 查看全局项目、全局印象，以及当前（或获准查看的另一个）工作区的结论与阶段总览；只读，返回的短 ID 用于更新或勾选。 |
| `global_memory_save` | 新增或改写记忆；使用 `scope` 指定全局项目 / 全局印象 / 工作区，传 `id` 为改写。仅在主人明确要求或经确认卡确认后使用。 |
| `global_memory_delete` | 删除已存在的记忆；先用 `global_memory_list` 取得 ID，ID 不存在时不要重复调用。 |
| `global_memory_stage` | 维护当前或获准写入的工作区项目阶段总览：`add` / `update` / `remove`，以及由审批人会话 `check` / `uncheck`；阶段不带时间或提醒。 |
| `global_collab_list` | 列出可派活的主会话目标（默认 `scope=targets`），或当前会话参与的协作线程（`scope=threads`）；不列出 side / rewind / subagent / 归档会话。 |
| `global_collab_read` | 读取线程详情，或不给 ID / `inbox:true` 时查看当前会话收件箱、参与线程与本工作区等待取消摘要；只有线程参与者可读。 |
| `global_collab_send` | 向可派活主会话发送协作请求；返回目标会话信息、`requestId` / `threadId`、授权方式与投递状态，未授权时返回 `pending_confirm` 与确认卡。 |
| `global_collab_reply` | 回复当前会话参与的线程：目标可用 `accept` / `progress` / `clarify` / `result` / `fail`，发起方在 waiting 状态可用 `answer`；会校验授权与角色，终态后拒绝。 |
| `global_collab_cancel` | 发起方（或主人从页面）取消协作线程；目标不能借取消操作取消别人的任务，终态线程不能再回复。 |

工具名、参数与返回的 requestId / threadId / messageKey 幂等语义保持稳定；同一幂等键重复调用返回原结果，不会重复投递。

## 默认权限与确认

每个工作区的协作开关相互独立，默认值如下：

| 设置 | 默认 | 说明 |
|---|---|---|
| 同工作区协作 | 开 | 同工作区主会话之间可直接发起请求。 |
| 跨工作区协作 | 关 | 需在当前工作区页面手动开启，或在本轮给出点名目标的一次性主人原话授权。 |
| 空闲时唤醒（`idleWake`） | 开（自插件 0.2.0 起） | 目标空闲时以 followup 唤醒一轮；可在每个工作区单独关闭。关闭后请求作为 pre-step 等目标下一自然轮。 |
| 不可逆动作需确认 | 开 | 部署、推送、删除等不可逆动作须先征得主人确认；插件不替代 DSH 原生权限询问。 |

全局记忆另有一组工作区级开关：参与共享（默认开；aurabot / QQ 聊天类工作区除外）、读全局（默认开）、写全局（默认开）、读其他工作区（默认关）、写其他工作区（默认关）。

跨工作区请求若未获授权，会进入 `pending_confirm` 并返回确认卡；主人同意后才发送，拒绝或超时不会自动发送。确认提示默认保留 10 分钟，待确认线程保留 24 小时；超时状态为 `confirm_timeout`，可按页面提示重试。

## 无回执派发（0.2.0 起）

- `global_collab_send` **直接返回目标信息**：目标 `sessionId`、短 ID、标题、工作区、live / agent 状态，以及 `requestId`、`threadId`、授权方式与 `delivery` 状态。
- 目标用 `global_collab_reply` 记录 `accept` / `progress` / `clarify` / `result` / `fail` 时，**回复只写入线程，不会自动唤醒或注入发起方**。发起方需要时主动调用 `global_collab_read`，或在「全局协作 → 跨会话日志」页面查看。
- 发起方处于 waiting 时用 `global_collab_reply` 发送的 `answer` **仍会送达目标**；`waitCancelled`、失败提示、授权、确认与停止逻辑保持不变。
- 目标不回复时，线程会停留在已送达等状态直到 TTL 到期，这属于预期行为，不代表投递失败。
- 线程进入终态（`completed` / `cancelled` / `failed` / `expired` 等）后回复授权失效；参与者不能借线程转委托、修改权限或读写对方工作区的独立记忆。

## 等待、取消与 TTL

- 目标正在运行时，`send` 会先登记等待并等目标空闲后注入；主人可停止等待。等待被中止时，对未送达的一侧记录一次“等待已取消”提醒（`waitCancelled`），在目标下次加载或下一轮出现。
- 目标从未加载 / 从未打开时，请求不会凭空唤醒目标，等待取消提醒也不会自动送达。
- 默认 TTL：`idleWake` 开启时未投递等待 2 小时，关闭时 7 天；已送达 1 小时；进行中 24 小时；等待补充 2 小时 / 7 天（按是否空闲唤醒）；终态线程默认保留 30 天、最多保留 500 条终态线程。
- 调度与过期清理由插件后台执行；参数保存在 `collab.json` 的 `settings` 中，可随数据保留。

## 数据存储

- 默认数据目录：`<DSH_HOME>/plugins-data/dsh-global-cooperation/`（相对 DSH 数据根目录，不是固定盘符路径）。
- 目录内容：`memory.json`（全局项目 / 印象、工作区结论、阶段、改动队列）、`collab.json`（线程、授权、收件箱、等待、TTL 设置）、`recycle/<时间戳>/<sessionId>/`（隔离的会话日志与缓存）、`recycle-audit.jsonl`（回收站审计）。
- 写入方式：先写临时文件再原子重命名；损坏的 `memory.json` 会保留 `.damaged-<时间戳>` 副本并报 `STORE_DAMAGED`，不会用空数据覆盖。
- 插件卸载**不会删除数据**；重新安装后仍可读取原数据目录。
- 高级覆盖：记忆文件路径优先级为 `config.storePath` > 环境变量 `DSH_GLOBAL_COOPERATION_FILE` > 兼容环境变量 `DSH_GLOBAL_MEMORY_FILE` > 默认路径；`collab.json` 默认与记忆文件同目录，可用 `config.collabStorePath` 显式覆盖。新旧环境变量同时设置且指向不同文件时，插件拒绝启动。

### 从旧版升级

- 旧包名 `dsh-global-memory` 已更名为 `dsh-global-cooperation`；请只启用新包，不要同时启用新旧两个 bundle。
- 默认数据目录从旧的 `plugins-data/dsh-global-memory/` 改为 `plugins-data/dsh-global-cooperation/`。运行时**不会自动移动**旧目录。
- 启动保护：如果在默认路径下，新目录还没有 `memory.json`，而旧目录 `plugins-data/dsh-global-memory/` 仍有内容，插件会拒绝加载并给出迁移提示，避免在新目录静默创建空数据。
- 迁移应在 DSH 完全退出后、先备份旧目录再移动；迁移完成后新目录应包含完整 `memory.json`、`collab.json`、回收站与审计文件。
- 旧环境变量 `DSH_GLOBAL_MEMORY_FILE` 仍作为显式覆盖兼容，并会提示改用 `DSH_GLOBAL_COOPERATION_FILE`；显式覆盖不触发默认路径的启动保护。

## 兼容标识

以下名称是客户端、协议与已有数据使用的兼容标识，不属于对外承诺的第三方 REST API：

- HTTP 路由前缀：`/global-memory/api/*`（记忆与页面）与 `/global-collab/api/*`（协作）。
- Cordis 服务名：`globalCollab`。
- Action Card 类型：`global_memory_proposal`、`global_collab_confirm`。
- 9 个工具名（见上表）、技能名 `global-memory`、斜线命令 `/memory`、侧栏页标识 `global-memory`。
- 数据文件名：`memory.json`、`collab.json`、`recycle/`、`recycle-audit.jsonl`。

## 已知限制

- 只为普通主会话提供记忆 / 协作工具与注入；子会话（subagent）、side、rewind 与归档会话不参与派发。
- 离线期间的记忆改动不会注入休眠会话，等其下次恢复时按队列补一次；未消费条目超过 200 条时截掉较旧条目。
- 压缩提醒基于近似用量，不保证早于自动压缩触发；压缩后简报作为兜底。
- 跨工作区访问只记录摘要审计，不复制原始聊天，不读写 diary-tool、aurabot 自带记忆、待办本或其它记忆插件的数据。
- 交付物只传路径 / 分支 / 链接 / 说明，不搬运文件内容。
- 等待取消提醒依赖目标 agent 加载或下一轮；目标从未打开时不会送达。
- 数据目录迁移是显式的离线维护步骤，插件运行时不自动 rename 或回退。
- 仅面向 DSH Desktop `0.4.0-rc.1` 验证；其它 DSH 版本可能因依赖接口变化而不兼容。

## 目录结构

| 路径 | 说明 |
|---|---|
| `index.mjs` | Host 入口：工具、技能、Action Card、斜线命令、HTTP 路由与注入调度。 |
| `lib/store.mjs` | 记忆数据层、权限、队列、阶段与逻辑错误。 |
| `lib/workspace-view.mjs` | 工作区规范化、重复遗留项隐藏与选择映射。 |
| `lib/legacy-cleanup.mjs` | 旧版空工作区行的一次性门控清理与持久别名写入。 |
| `lib/data-paths.mjs` | 默认数据路径、环境变量优先级、冲突拒绝与未迁移启动保护。 |
| `lib/collab.mjs` | 协作数据层、状态机、授权与审计。 |
| `lib/collab-host.mjs` | 协作 Host 执行：投递、等待、提醒、回收站与恢复。 |
| `lib/client.js` | 侧栏入口、全局协作页面（三个 banner）与 Action Card 组件。 |
| `cordis.patch.yml` | bundle 注册补丁。 |
| `locale/en.json`、`locale/zh.json` | 插件元信息本地化。 |
| `icon.svg` | 插件图标。 |
| `package.json`、`README.md`、`LICENSE`、`CHANGELOG.md` | 包描述、说明、许可证与版本记录。 |

## 许可证

[MIT](LICENSE) © 2026 dsh-global-cooperation contributors
