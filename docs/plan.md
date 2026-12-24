# CodeLearn Studio — 面向源码学习的交互式 AI 工作台设计方案

## 1. 项目定位与设计原则

CodeLearn Studio 是一个本地运行的单机 Web 应用（浏览器访问 `http://localhost:3721`），核心目标是帮助开发者**通过交互式可视化与源码联动，高效读懂一个陌生编程项目**。

核心架构决策：

1. **纯 CLI 直连（零 Agent SDK 依赖）**：直接通过 Node.js `child_process.spawn` 调用本机已安装的 `claude` 和 `codex` 可执行文件，使用二者原生的结构化流协议（`stream-json` / `exec --json` / `app-server`），避免使用 PTY 终端模拟（xterm.js）作为主交互通道。此举可直接复用本机登录态与订阅、零 SDK 版本绑定，同时拿到结构化事件流用于前端渲染。
2. **双轨混合可视化引擎**：高频代码学习场景（依赖图、执行时序步进器、代码导读、自测题、统计图表）使用前端原生组件渲染，与右侧源码查看器双向联动；开放式互动需求（自定义算法模拟器、参数计算器、交互演示）由 AI 实时生成自包含 HTML/JS，在隔离 `iframe` 沙箱中运行。
3. **默认只读保护**：以项目真实目录作为 CLI 子进程的 `cwd`，默认禁止写盘操作，避免学习过程中意外修改原仓库文件。

---

## 2. 核心工作流与界面布局

### 2.1 核心业务流

```text
导入项目（本地目录 / GitHub 仓库）
  -> 配置工作上下文（分支或 Commit + 只读模式 + 选择 Claude Code / Codex）
  -> 围绕源码提问（自由提问 / @引用文件 / 划选源码追问 / 快捷导读指令）
  -> 后端拉起对应 CLI（cwd=项目路径），流式解析事件并推送至前端
  -> 前端同屏渲染「文字讲解 + 交互组件」，支持点击节点跳转源码与本地交互实验
  -> 钉选高质量交互卡片至项目知识板，供后续复习
```

### 2.2 三栏联动界面布局（ASCII UI）

```text
+---------------------------------------------------------------------------------------------------+
| [Project: next.js (main @ 3a9f1c) v]  [+ 导入项目]   [Agent: Claude Code v] [只读模式: ON]  [设置] |
+-------------------+---------------------------------------------+---------------------------------+
| 文件树 / 知识板    | 对话与交互画布                               | 源码查看器 (按需展开/收起)        |
| [文件] [已钉选(3)] |                                             | src/server/router.ts         [x]|
|                   |  U: 请求路由是如何从入口分发到 Handler 的？    |  38  export function match(req){|
| > src/            |     用可单步追踪的图解释                      |  39    const url = parse(req)   |
|   > server/       |                                             | >40    for (const r of routes) {|
|     * router.ts   |  AI: [已读取 3 个文件: index.ts, router.ts...] |  41      if (r.test(url))       |
|       handler.ts  |  请求分发分为三段，点击下方步骤可单步追踪：      |  42        return r.exec(req)   |
|   > client/       |  +---------------------------------------+  |  43    }                        |
|   package.json    |  | [交互组件: 时序步进器]  [钉选] [全屏]   |  |  44  }                          |
|                   |  | Step 2/4: 中间件链匹配                  |  |                                 |
|                   |  | [HTTP] -> [Middleware] -> [Router*]     |  |  --- 划选代码悬浮操作 ---        |
|                   |  | 状态: matched=false, params={id:"42"}   |  |  [问 AI] [画执行流程图]          |
|                   |  | [< 上一步]  [下一步 >]  [跳转 router:40] |  |                                 |
|                   |  +---------------------------------------+  |                                 |
|                   |                                             |                                 |
|                   |  可以用下面的模拟器测试不同路由匹配优先级：    |                                 |
|                   |  +---------------------------------------+  |                                 |
|                   |  | [沙箱小工具: 路由优先级计算器]   [钉选]  |  |                                 |
|                   |  | 路径: [/api/users/[id]  ] [测试匹配]    |  |                                 |
|                   |  | 命中规则: DynamicRoute (权重: 70)       |  |                                 |
|                   |  +---------------------------------------+  |                                 |
|                   |                                             |                                 |
|                   | [快捷: 项目全景图] [启动链路] [核心概念测验]  |                                 |
|                   | +-----------------------------------+ [发]  |                                 |
|                   | | 输入问题，或输入 @ 引用项目文件... | [送]  |                                 |
|                   | +-----------------------------------+       |                                 |
+-------------------+---------------------------------------------+---------------------------------+
```

---

## 3. 核心模块设计

### 3.1 项目接入与 GitHub 管理

1. **本地目录导入**：通过后端目录选择接口读取本机绝对路径，原地只读引用，不复制源码。若目录含 `.git`，自动解析当前分支、HEAD Commit SHA 与远端地址。
2. **GitHub 仓库拉取**：
   - 支持输入 `https://github.com/owner/repo`、`git@github.com:owner/repo.git` 或简写 `owner/repo`。
   - 设置页维护默认工作根目录（默认 `~/codelearn-workspaces`），克隆目标路径固定为 `<workspaceRoot>/<owner>/<repo>`。
   - 默认执行 `git clone --depth 1` 缩短拉取耗时；用户查看完整历史或切换非默认分支时，按需执行 `git fetch --unshallow` 或单分支 fetch。
3. **GitHub 账号与鉴权策略**：
   - 公开仓库免配置直接拉取。
   - 私有仓库或拉取账号仓库/Star 列表时，按以下顺序获取凭据：优先检测并复用本机 `gh auth token` → 其次读取用户在设置页配置的 Fine-grained PAT（仅需 `Contents: Read-only` 权限）。
   - Git 拉取凭据通过临时 `GIT_ASKPASS` 脚本传递，不把 Token 拼入命令行参数或 `.git/config` URL。
4. **版本管理**：支持在项目顶部栏切换分支/Tag（便于学习早期精简版本）以及一键 `git pull` 同步最新代码。

### 3.2 AI 引擎纯 CLI 适配层

后端定义统一的 `AgentAdapter` 接口，各引擎以选中项目的本地路径作为 `cwd` 启动子进程，将不同 CLI 的原生事件流归一化为同一套内部事件。

#### 环境预检

服务启动及打开设置页时检测本机依赖状态：

- `git --version`、`gh --version`（可选）
- `claude --version`（检测 Claude Code 是否可用）
- `codex --version`（检测 OpenAI Codex 是否可用）

未安装或调用返回鉴权错误时，前端直接展示对应 CLI 的安装/登录引导，不阻断另一引擎使用。

#### 双引擎接入规格

| 维度 | Claude Code Adapter | OpenAI Codex Adapter |
| :--- | :--- | :--- |
| **启动命令（MVP）** | `claude -p --output-format stream-json --verbose --include-partial-messages` | `codex exec --json --sandbox read-only` |
| **多轮续聊** | 记录 `session_id`，后续轮次追加 `--resume <session_id>` | 记录 `thread_id`，后续轮次调用 `codex exec resume <thread_id> --json` |
| **进阶常驻模式（Phase 2/3）** | 支持 `--input-format stream-json` 双向流 | 切换至 `codex app-server`（stdio JSON-RPC 2.0），支持中途打断与审批转发 |
| **提示词注入** | `--append-system-prompt <learnPrompt>` | 首轮在 stdin 注入完整学习/面试 Prompt，续聊每轮附带讲解风格/面试节奏与精简 Widget 契约速查以防压缩漂移 |
| **默认只读保护** | `--permission-mode dontAsk --allowedTools "Read,Glob,Grep" --disallowedTools "Edit,Write,NotebookEdit"`（可配置白名单放行 `Bash(git log *)` 等只读命令） | `--sandbox read-only` + `approval_policy="never"`（OS 级沙箱禁止写文件） |
| **未知字段兼容** | JSON 解析按行容错，忽略未识别的扩展字段，原始事件可写入会话调试日志 | 同左 |

#### 统一内部事件流（后端 → 前端 SSE）

```ts
export type AgentEvent =
  | { type: 'session_ready'; sessionId: string; externalSessionId?: string; engine: 'claude' | 'codex' }
  | { type: 'status'; phase: 'thinking' | 'reading' | 'writing' | 'compacting'; detail?: string }
  | { type: 'context_compacted'; trigger?: 'auto' | 'manual'; preTokens?: number; postTokens?: number }
  | { type: 'tool_activity'; id: string; tool: string; target?: string; status: 'running' | 'done' }
  | { type: 'text_delta'; delta: string }
  | { type: 'widget_start'; id: string; mode: 'native' | 'sandbox'; kind: string }
  | { type: 'widget_delta'; id: string; chunk: string }
  | { type: 'widget_end'; id: string }
  | {
      type: 'turn_complete';
      messageId: string;
      usage?: { inputTokens?: number; outputTokens?: number; contextTokens?: number; contextWindow?: number };
    }
  | { type: 'error'; code: string; message: string };
```

#### 子进程生命周期管理

- 后端维护 `activeRuns: Map<sessionId, ChildProcess>`。
- 用户点击“停止生成”、切换会话、关闭 SSE 连接或服务收到 `SIGINT`/`SIGTERM` 时，立即向对应子进程组发送 `SIGTERM`（超时 3 秒未退出则 `SIGKILL`），杜绝僵尸进程。

### 3.3 双轨交互式可视化引擎

#### 统一流式识别协议

通过注入的 System Prompt 约定：当内容适合可视化或交互式体验时，在正常 Markdown 文本中嵌入带标识的代码块，后端流式状态机实时识别围栏起止并拆分为 `widget_start / widget_delta / widget_end` 事件推送给前端：

- 轨道 A（原生组件）：```` ```widget:<kind> ````，内容为 JSON
- 轨道 B（自由沙箱）：```` ```widget:interactive-html ````，内容为自包含 HTML（含内联 CSS/JS）
- 兼容降级：```` ```mermaid ```` 自动归入原生 Mermaid 渲染器

#### 轨道 A：代码学习专用原生组件目录

| `kind` | 用途 | 关键交互与源码联动 |
| :--- | :--- | :--- |
| `architecture-graph` | 模块分层、调用依赖、数据流图 | 基于 React Flow；节点携带 `filePath` / `line`，点击直接打开并高亮源码，支持一键追问节点 |
| `sequence-stepper` | 请求生命周期、函数调用链单步追踪 | 支持上一步/下一步/自动播放，每步联动高亮变量快照与对应源码行 |
| `code-walkthrough` | 跨文件核心代码导读 | 按阅读顺序展示关键代码段及行内批注，点击标题跳转完整源码文件 |
| `quiz` | 概念自测与代码输出预测题 | 本地即时判题与解析，答错提供“让 AI 补讲前置概念”按钮 |
| `chart` | 复杂度对比、模块体积、依赖扇入扇出 | 基于 ECharts，支持图例筛选与数据提示 |
| `mermaid` | 通用流程图、状态机、ER 图兜底 | 支持缩放平移、全屏查看与导出 SVG |

原生组件 JSON Schema 概览（以 `architecture-graph` 和 `sequence-stepper` 为例）：

```json
// widget:architecture-graph（支持宏观大模块 groups 分层与点击下钻子模块）
{
  "title": "HTTP 请求分发架构",
  "groups": [
    { "id": "http", "label": "接入与路由层", "summary": "接收请求并完成路径匹配", "layer": 0 }
  ],
  "nodes": [
    { "id": "entry", "label": "Server Entry", "group": "http", "filePath": "src/index.ts", "line": 12 }
  ],
  "edges": [
    { "source": "entry", "target": "router", "label": "dispatch(req)" }
  ]
}
```

```json
// widget:sequence-stepper
{
  "title": "路由匹配执行链路",
  "steps": [
    {
      "title": "解析 URL",
      "actor": "Router",
      "description": "剥离 query 参数并规范化路径",
      "filePath": "src/server/router.ts",
      "line": 39,
      "state": { "rawUrl": "/api/users/42?tab=1", "pathname": "/api/users/42" }
    }
  ]
}
```

#### 轨道 B：隔离沙箱实时小工具（`widget:interactive-html`）

用于承载开放式互动内容（参数计算器、缓存淘汰模拟器、并发调度动画、算法演练台等）：

- **安全隔离**：挂载于受限 `<iframe sandbox="allow-scripts">`（严禁添加 `allow-same-origin`），通过 `<meta http-equiv="Content-Security-Policy">` 限制 `default-src 'none'; script-src 'unsafe-inline' http://localhost:<port>/sandbox-libs/; style-src 'unsafe-inline' http://localhost:<port>/sandbox-libs/; img-src data: blob:; connect-src 'none'`。
- **本地离线运行时**：后端静态托管精选基础库（如 Chart.js、D3、基础样式表），沙箱模板自动注入，不依赖外网 CDN，离线稳定可用。
- **容错与自修复**：沙箱脚手架捕获 `window.onerror` 与未处理 Promise 异常并回传宿主；组件卡片右上角提供「查看源码」「全屏」和「让 AI 修复」按钮（自动把报错栈与当前 HTML 发回 AI 修正）。

#### 宿主与组件双向通信桥（`learnBridge`）

参考 MCP Apps 的 `postMessage` JSON-RPC 思想，沙箱内自动注入轻量 `window.learnBridge`，原生组件复用同一套回调接口：

- `learnBridge.openFile(path: string, startLine?: number, endLine?: number)`：打开右侧源码查看器并滚动高亮目标行。
- `learnBridge.askAI(prompt: string, context?: Record<string, unknown>)`：将用户在组件内的交互结果作为上下文发起新一轮提问。
- `learnBridge.resize(height: number)`：通知宿主自适应调整 `iframe` 高度，消除双滚动条。

宿主监听 `message` 事件时，严格校验 `event.source === iframe.contentWindow` 及消息类型白名单，绝不对回传内容执行 `innerHTML`。

### 3.4 源码学习专项体验

1. **快捷导读指令**：项目首页/输入框上方提供一键模板——「项目全景架构图」「主入口启动链路」「推荐阅读顺序」「核心机制自测」。
2. **源码划选联动**：右侧代码查看器划选代码块后浮出操作栏（「解释这段代码」「画执行时序图」），自动附带 `filePath:startLine-endLine` 与选中片段。
3. **跨引擎会话对比**：同一项目下可建多个学习会话并自由指定 Claude Code 或 Codex，支持并行对照理解。
4. **学习卡片钉选（Knowledge Board）**：任意原生组件或沙箱小工具支持一键钉选，将完整渲染数据存入 SQLite，下次打开项目直接查阅，无需重复消耗模型 Token。

---

## 4. 技术选型与系统架构

### 4.1 技术栈

全栈 TypeScript（`npm workspaces` Monorepo），依赖精简且免原生 C++ 编译：

- **前端（`packages/web`）**：React 18 + Vite 5 + TypeScript + Tailwind CSS + Zustand + Shiki（源码高亮）+ `@xyflow/react`（架构图）+ ECharts + Mermaid + Marked/DOMPurify
- **后端（`packages/server`）**：Node.js 22 LTS + Fastify 4 + TypeScript + `sql.js`（纯 WASM SQLite，规避 WSL2 跨盘原生编译问题，原子重命名落盘）+ SSE（`text/event-stream`）
- **共享层（`packages/shared`）**：前后端共用 DTO、SSE `AgentEvent` 与 Widget Schema 类型定义及 Zod 校验

### 4.2 目录结构

```text
learn/
├── AGENTS.md
├── docs/
│   ├── plan.md                 # 本设计文档
│   └── todo.csv                # 分期实施任务表
├── packages/
│   ├── shared/
│   │   └── src/
│   │       ├── types.ts        # Project / Session / Message / AgentEvent 类型
│   │       └── widgets.ts      # 原生 Widget Schema 与校验规则
│   ├── server/
│   │   └── src/
│   │       ├── index.ts        # Fastify 入口与优雅退出清理
│   │       ├── db/             # SQLite 连接、迁移脚本与 Repository
│   │       ├── agents/         # AgentAdapter 接口、claudeAdapter、codexAdapter、流式围栏解析器
│   │       ├── services/       # gitService、fileService、envCheckService、settingsService
│   │       ├── prompts/        # 代码学习导师与 Widget 协议系统提示词
│   │       └── routes/         # projects / sessions / files / pins / settings REST + SSE 路由
│   └── web/
│       └── src/
│           ├── components/     # TopBar / FileTree / CodeViewer / ChatPanel / SettingsModal
│           ├── widgets/        # WidgetRegistry / ArchitectureGraph / SequenceStepper / CodeWalkthrough / Quiz / Chart / Mermaid / SandboxIframe
│           ├── stores/         # Zustand 状态管理
│           └── lib/            # API 客户端、SSE 消费器、Bridge 协议封装
└── package.json
```

### 4.3 SQLite 核心表结构

- `settings(key TEXT PRIMARY KEY, value TEXT)`：默认克隆目录、默认引擎、只读策略等本地配置。
- `projects(id, name, source_type, local_path, repo_url, default_branch, current_ref, created_at, updated_at)`：已导入项目元数据。
- `sessions(id, project_id, title, engine, external_session_id, read_only, created_at, updated_at)`：项目下的学习会话与 CLI 外部会话 ID 映射。
- `messages(id, session_id, role, content_markdown, tool_logs_json, widgets_json, created_at)`：完整对话与结构化组件快照。
- `pinned_widgets(id, project_id, session_id, message_id, title, mode, kind, payload, created_at)`：钉选到项目知识板的交互卡片。

### 4.4 核心 API 契约

- `GET /api/env/check`：检测 `git` / `gh` / `claude` / `codex` 可用性与版本。
- `GET/PUT /api/settings`：读写默认拉取目录、GitHub 凭据模式与默认配置（响应中对 PAT 脱敏）。
- `GET/POST/DELETE /api/projects`：项目列表、导入本地目录或克隆 GitHub 仓库（克隆进度通过 SSE 推送）、移除记录。
- `POST /api/projects/:id/git/pull`、`POST /api/projects/:id/git/checkout`：同步远端与切换分支/Tag。
- `GET /api/projects/:id/tree`、`GET /api/projects/:id/file?path=...`：懒加载目录树与只读文件内容读取。
- `GET/POST /api/projects/:id/sessions`、`POST /api/sessions/:id/messages`（SSE 流式返回 `AgentEvent`）、`POST /api/sessions/:id/abort`：会话管理、提问与中断。
- `GET/POST/DELETE /api/projects/:id/pins`：项目知识板钉选卡片增删查。

---

## 5. 分期实施路线图

- **Phase 0（工程初始化）**：初始化 Git 仓库、`pnpm` Monorepo、TypeScript/Vite/Fastify 基础脚手架、SQLite 迁移与环境检测接口。
- **Phase 1（MVP — 跑通完整学习闭环）**：
  - 本地目录导入 + GitHub 克隆（默认工作目录、`gh`/PAT 鉴权、克隆进度流）
  - Claude Code 与 Codex 纯 CLI 直连适配器（只读保护、流式解析、多轮续聊、子进程清理）
  - 三栏联动工作台（懒加载文件树 + 对话流 + Shiki 源码查看器与行高亮跳转）
  - 首批可视化组件：`mermaid`、`architecture-graph`、`sequence-stepper`、`interactive-html` 安全沙箱及 `learnBridge`
- **Phase 2（学习体验深化与知识沉淀）**：
  - 补齐 `code-walkthrough`、`quiz`、`chart` 原生组件与沙箱一键 AI 修复
  - 源码划选追问、`@文件` 引用补全、快捷学习指令模板
  - 学习卡片钉选（知识板）与 Markdown 笔记导出
  - 模拟面试模式（`mode: 'interview'`）：默认「综合简历深挖」采用真实盲听口述驱动 + 项目延伸八股追问 + 源码后台验真（另提供架构选型与源码闭卷 Code Review 视角），支持难度、题量、可选目录范围及参考面经/岗位偏好配置，闭卷保护与单题追问节奏，收尾产出含浅层/高手思路对照的 `widget:interview-report` 五维能力雷达复盘报告并支持薄弱点一键回学习模式补课
  - Codex 升级接入 `codex app-server` 实现更细腻的会话控制与中途打断
- **Phase 3（生态扩展与进阶模式）**：
  - 内置本地 MCP Server，对齐 MCP Apps 标准提供强 Schema 校验的交互组件工具
  - 基于 `git worktree` 的“实验性改代码模式”与 GitHub 账号仓库/Star 列表一键导入

---

## 6. 安全、数据与性能防护

1. **沙箱安全边界**：`interactive-html` 严格使用 `sandbox="allow-scripts"`（禁止 `allow-same-origin`）叠加严格 CSP 与 `connect-src 'none'`；宿主 `postMessage` 校验 `event.source` 与动作白名单，不信任任何来自沙箱的数据。
2. **命令注入与路径穿越防护**：所有 `git` / `claude` / `codex` 调用统一使用 `spawn(bin, args, { shell: false })`；文件接口先 `path.resolve` 并校验 `realpath` 仍位于项目根目录内；Git URL 仅放行 `https://github.com/` 与 `git@github.com:` 白名单格式，分支名拒绝 `-` 开头防止参数注入。
3. **凭据与日志脱敏**：PAT 禁止写入日志、异常信息或前端完整回显；本地落盘文件权限设为 `0600`；Git 克隆使用临时 `GIT_ASKPASS` 并在命令结束后立即删除。
4. **只读策略显式校验**：Claude Code 必须在参数中显式禁用写文件工具（不能只依赖 `plan` 模式）；切换为非只读实验模式需用户二次确认。
5. **大仓库性能与进程回收**：目录树默认跳过 `.git`、`node_modules`、`dist`、`build`、`target` 等高频大目录并按层懒加载；单文件读取设大小上限（如 1MB，超出则提示分段查看）；后端全程追踪活跃子进程确保异常断开时及时回收。

---

## 7. 参考资料

- [Claude Code Headless / Programmatic Mode 官方文档](https://code.claude.com/docs/en/headless)
- [Claude Code Permission Modes 官方文档](https://code.claude.com/docs/en/permission-modes)
- [OpenAI Codex Non-Interactive Mode (`codex exec --json`)](https://developers.openai.com/codex/noninteractive)
- [OpenAI Codex App Server (JSON-RPC 2.0)](https://developers.openai.com/codex/app-server/)
- [MCP Apps 官方标准规范 (`io.modelcontextprotocol/ui`)](https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/)
- [OpenAI: How We Built Intelligent UI](https://openai.com/index/how-we-built-intelligent-ui/)
