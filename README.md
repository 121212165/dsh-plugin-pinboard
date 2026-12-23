# dsh-plugin-pinboard

> 🧩 **dsh 插件家族**（22 件）：总目录 **[dsh-plugin-family](https://github.com/121212165/dsh-plugin-family)** ｜ 明星插件：**[ide-hub](https://github.com/121212165/dsh-plugin-ide-hub)** 跨 IDE 统一管理 · **[task-forge](https://github.com/121212165/dsh-plugin-task-forge)** 跨窗口无损交接 · **[quota](https://github.com/121212165/dsh-plugin-quota)** 实时用量仪表


**EN** · Cross-session pinboard: `/pin` stores a note, and pinned notes ride into every session's system prompt inside a hard budget (`limit` × `maxChars`, section order 700 so tool sections start after 1000); `pin_add` lets the model pin on its own. Since v0.2 it also carries fact-vault's searchable library (`/facts`, `fact_search`) — stored in the same file, tagged, and deliberately never injected. · 50 `node --test` green · `npm run check` passing · **mount, commands, tools and cross-session injection verified** in `@deepseek-ai/dsh@0.2.2-rc.1` (isolated profile): session A's `/pin` reached session B's system prompt while a saved fact did not · a bad config (`limit: -1`) fails at boot naming `pinboard` instead of dragging the harness down.

DeepSeek Harness (dsh) 插件：**跨会话置顶便签**。在任何会话里 `/pin` 一次，这条便签就会注入**之后每一个会话**的系统提示——不用重复交代，不用改 agent 配置文件。

适合回答："我怎么让 dsh 永远记住'回答用中文''别动 main 分支'这类长期约定？"

同系列：[prompt-vault](https://github.com/121212165/dsh-plugin-prompt-vault)（提示词弹药库，手动发送）· [session-insights](https://github.com/121212165/dsh-plugin-session-insights)。与 [fact-vault](https://github.com/121212165/dsh-plugin-fact-vault) 的关系（v0.2 起）：**它的表面已并到这里**——同一套动词、同一套 `#标签` 语法、同一套打分（标签 3 分 / 正文 1 分），只是存进同一个 `pins.jsonl`。分工本来就靠消费方式：便签"每次都直接告诉模型"，事实"模型自己去查"。审计指出 fact-vault 的病是"存了没有消费端"，所以这里把事实条目明确排除在注入预算之外，靠 `/facts find` 与 `fact_search` 取用；搬家用 `/facts import`（只读源文件）。

## 边界说明

便签的持久化和系统提示注入是插件可以验证的范围；注入会影响上下文，但**不能保证模型一定遵循便签**。`/pins` 中的 `●/○` 只表示是否进入当前注入预算，不表示模型是否执行。便签默认对同一 `DSH_HOME` 下的所有会话生效；标签只是分类/检索元数据，不改变作用域。

## 用法

- **`/pin <一句话> [#标签…] [~7d]`**：置顶一条便签（多余空白压成单行；重复内容不重复入库并合并新标签）。`~7d / ~12h / ~2w / ~30m / ~90s` 设过期，过期自动停止注入；标签是元数据，**不进注入正文**，只用于列表与检索。`##标签` 会归一为 `#标签`。
- **`/facts save|find|list|rm|import`**：事实库（存下来供检索，**不注入**）。`save 事实 #标签` / `find 关键词` / `rm <id>`；`import [--from <路径>]` 一次性搬 `~/.dsh/fact-vault/facts.jsonl`——**只读源文件**，重复跳过、坏行计数，源文件字节不动。`--from` 后缺路径会报用法错误，不会偷偷导入默认文件；带空格的路径可用引号包裹。
- **`/unpin <id>`**：取消置顶（`#` 前缀可带可不带）；同 id 的事实条目不会被误删。
- **`/pins`**：列出全部便签，`●` 表示真的会注入、`○` 表示因超出条数/字符上限被挤出去了；`/pins clean` 一键清理已过期便签。
- **`pin_add` 工具**：模型自己置顶——只在用户明确说"记住/以后都"时调用，返回值会告知是否进入了注入预算。

- **`fact_search` 工具**：模型自查事实库（标签命中 3 分、正文命中 1 分）。回答"我们之前定过/查过 X 吗"之前先调它，而不是凭记忆答——这条消费端正是 fact-vault 缺的。

## 配置

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | |
| `dataPath` | `~/.dsh/pinboard/pins.jsonl` | 便签与事实共用的单文件库 |
| `limit` / `maxChars` | `12` / `1200` | **注入预算**：只算便签，事实永远不占额度；`maxChars` 含段落标题+说明+便签行 |
| `maxSinglePinChars` | `0` | 单条便签行字符上限（`0` = 不限）；超长单条截断后仍会尝试容纳后续便签 |
| `nudge` | `false` | 库里有事实条目时，在段落末尾附加一句“先调用 `fact_search` 查事实库”的提醒 |
| `order` | `700` | 注入段在系统提示里的位置 |
| `factLimit` | `10` | `/facts find` 与 `fact_search` 最多打印几条命中 |
| `factsPath` | `~/.dsh/fact-vault/facts.jsonl` | `/facts import` 的默认源文件 |

`order` / `factLimit` / `factsPath` 走启动自检：填错即启动失败并点名 pinboard。

便签存为 `~/.dsh/pinboard/pins.jsonl`（按月不切分，单文件）。注入通过 `ctx.systemPrompt.section()`，段落文本是**每次组装时求值**的 provider，所以中途新增的便签下一回合就生效，不需要重启 dsh。

## 注入预算（关键设计）

便签会长期占系统提示，所以预算是硬的：

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 关掉则完全不注册命令与段落 |
| `dataPath` | `~/.dsh/pinboard/pins.jsonl` | 便签文件 |
| `limit` | `12` | 最多注入几条 |
| `maxChars` | `1200` | 注入段整段（标题+说明+便签行）的字符上限 |
| `maxSinglePinChars` | `0` | 单条便签行上限（`0` = 不限） |
| `order` | `700` | 系统提示段落顺序（官方工具段落从 1000 起，700 在策略段之后、工具段之前） |
| `nudge` | `false` | 有事实时追加 `fact_search` 提醒 |

选择规则：按 `at` 倒序（最新优先；同一时间戳按 id 倒序稳定比较），逐条累加字符，装不下就停。**唯一一条超长时截断而不是丢弃**（末尾加 `…`），保证最新一条一定到达。

注入段落形态：

```text
## 置顶便签（pinboard）
用户置顶的持久指令，跨所有会话生效，优先于临时对话中的同类约定：
- 一律使用中文回答
- 代码注释也使用中文
```

## 安装

三步，实测于 `@deepseek-ai/dsh@0.2.2-rc.1`（需 `pnpm` 在 PATH 上）：

```sh
# ① 装进 profile：dsh plugin 把参数原样转发给 pnpm，git 包会自动跑 prepare 构建 lib/
dsh plugin --profile web add github:121212165/dsh-plugin-pinboard
```

② 把本仓库根目录 `cordis.patch.yml` 的内容**并进** `$DSH_HOME/profiles/web/cordis.patch.yml`。
该文件默认是 `[]`，所以要么整份替换，要么把 insert 条目并进同一个数组；**不要直接追加**——
追加会形成两个 YAML 文档，启动即报
`failed to parse overlay ... end of the stream or a document separator is expected`（本机实测踩过）。

③ 重启 dsh。配置层与 client 半都要重启才生效（客户端按 boot 时算出的内容 rev 下发，硬刷新浏览器没用）。

自检挂载：`dsh --profile web --dump-config | grep dsh-plugin-pinboard`，应看到该条目。
## 验证状态

- 50 条 `node --test` 全绿（42 条原有 + 8 条 Round 3 回归），`npm run check`（typecheck + test + build）通过。
- **装配层（plugin.ts）测试**：`test/harness.ts` 用脚本化 mock ctx（commands/agents 捕获 + 假会话 followup 录制）驱动真实 `apply()`，数据落在临时目录，不触碰真实 `~/.dsh`。
- **挂载、命令、工具与跨会话注入实跑已验证**（`@deepseek-ai/dsh@0.2.2-rc.1` 隔离 profile，2026-12-23）：多会话 smoke 中 A 会话 `/pin 跨会话便签 #测试` + `/facts save 跨会话事实 #测试`，B 会话独立发起真实模型回合，其记录的系统提示（786 字符）包含 `## 置顶便签（pinboard）`、`- 跨会话便签` 与 `nudge` 提醒，**不含** `跨会话事实`；B 会话 `/pins` 看到便签、`/facts find #测试` 命中事实；ledger 1 `http_ok` / 1 attempt（smoke 独立，不计入 100+100）。
- **100 次基线 + 100 次玩法 A**：`runner/run-pinboard-100.mjs` 与 `runner/run-pinboard-playA.mjs` 在隔离 profile 跑完 10 批 × 5 prompt（每 prompt 强制 1 次真实 `pin_add`/`fact_search` 工具调用，工具回合+最终回答共 2 次模型 HTTP）及每批 `/pins`、`/facts find`（玩法 A 另有 `/unpin` 实时校验），真实调用数与断言见 `findings/pinboard-100-report.md`。
- **健壮性与回归修复**：`expandHome` 只展开 `~`、`~/...`、`~\...`，`~foo` 不再拼进家目录；`dataPath` 为目录或父路径被普通文件占用时，命令与工具统一返回可读中文错误（`dataPath 不是文件` / `dataPath 路径被文件占用`），不再裸抛 `EISDIR`/`EEXIST` 或把占用误报成空库；`parseLine` 拒绝空 `id`/空 `text`、把多行正文压成单行、校验 `tags`/`expiresAt` 类型，坏行保留并计数；重复 id 的删除与标签合并按条目身份作用域，不再误伤同 id 的另一类条目；`##标签` 归一后 `fact_search` 可命中；`/facts import --from` 缺路径/`--from=` 报用法错，不再回退导入默认文件，支持引号包裹的含空格路径；Windows 只读目标导致 rename 失败时清理临时文件并释放锁；同一时间戳的排序在 `findFacts` 与 `/facts list` 均按 id 倒序稳定。

## 测试

```bash
npm run check   # typecheck + node --test + tsc build
```

50 个测试（42 原有 + 8 回归）：纯函数 + 装配层，见上「验证状态」。装配层 harness 从 dsh-plugin-task-forge 复制，本仓是家族里第二个用它跑出全套覆盖的。

> 装配层测试 harness 借鉴 dsh-auto-review（222★，PerryLink）的 mountHarness 方法论，node:test 版实现来自 [dsh-plugin-task-forge](https://github.com/121212165/dsh-plugin-task-forge)（本家族首个装配层覆盖的插件）。
