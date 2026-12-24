# RepoDrill

**本地优先的 AI 源码深度学习与模拟面试工作台。**

> Local-first AI workbench for deeply understanding any codebase — directly drives your local Claude Code & Codex CLI in read-only mode to generate interactive architecture graphs, step-by-step execution tracers, sandboxed playgrounds, and source-verified mock interviews.

RepoDrill 是一个运行在本地的单机 Web 应用，帮助你高效拆解陌生代码库或开源项目：不经过任何第三方云端中转，直接调用本机已安装的 **Claude Code** 或 **OpenAI Codex** CLI，在默认只读保护下将静态源码转化为**可交互的架构图、执行时序步进器、沙箱实验工具**，并支持围绕真实源码开展**项目实战模拟面试**。

---

## 核心特性

### 1. 纯 CLI 直连，零 Agent SDK 依赖
- **双引擎自由切换**：直接调用本机 `claude`（`stream-json`）和 `codex`（`exec --json`）CLI，直接复用本机登录态与订阅，无需额外配置 API Key。
- **默认只读保护**：以目标项目目录为工作路径启动子进程，默认禁止写盘工具或强制只读沙箱，读源码不污染原仓库。
- **会话与上下文透明可控**：支持同一项目下多会话、跨引擎对照理解；实时展示工具读取进度、上下文占用与自动压缩状态，支持随时中止推理并自动回收子进程。

### 2. 双轨交互可视化 + 源码双向联动
- **7 类原生交互组件**：
  - `architecture-graph`：基于 React Flow 的分层可展开架构图，支持焦点流向高亮与点击节点直跳源码。
  - `sequence-stepper`：请求链路与函数调用单步追踪器，同步展示变量状态快照与对应源码行。
  - `code-walkthrough`：跨文件核心代码按序导读与行内批注。
  - `quiz`：概念自测与代码输出预测卡，本地即时判题，答错可一键让 AI 补讲前置知识。
  - `chart`：基于 ECharts 的模块体积、依赖扇入扇出等指标图表。
  - `mermaid`：流程图、状态机、ER 图渲染与全屏缩放查看。
  - `interview-report`：模拟面试五维能力雷达复盘报告。
- **隔离沙箱小工具（`interactive-html`）**：遇到算法模拟器、路由匹配计算器、并发调度动画等开放互动场景时，AI 可实时生成自包含交互页面，在严格受限的 `<iframe sandbox="allow-scripts">` 中运行，内置离线基础库与 `learnBridge` 双向通信桥，运行出错支持一键让 AI 自动修复。
- **全链路源码联动**：点击对话链接或图表节点即可在右侧 Shiki 源码查看器中精准定位高亮；划选任意代码片段可悬浮触发「解释代码」「画流程图」；输入框支持 `@文件` 补全与新项目快捷导读指令。

### 3. 项目实战模拟面试模式
- **真实面试流程**：支持「综合简历深挖」「架构选型」「源码闭卷 Code Review」三种视角，默认采用**盲听口述驱动 + 项目延伸八股追问 + 源码后台验真**，还原真实技术面节奏。
- **灵活定制**：可按需配置难度、题量、限定考察目录，以及自定义参考面经和目标岗位偏好，支持闭卷保护开关。
- **复盘闭环**：面试结束自动生成含浅层思路与高手思路对照的五维能力雷达报告，针对薄弱点一键切回学习模式补课。

### 4. 项目接入与知识沉淀
- **本地与 GitHub 双接入**：支持原地只读导入本地项目（自动识别 Windows / WSL 路径与 Git 元数据），也支持直接浅克隆 GitHub 仓库（公开库免配置，私有库优先复用本机 `gh auth token` 或设置页脱敏存储的 PAT），顶部栏可切换分支/Tag 及一键 `git pull`。
- **知识板钉选（Knowledge Board）**：任意原生组件或沙箱小工具可一键钉选至本地 SQLite 持久化保存，下次打开直接查阅无需重复消耗 Token，并支持导出 Markdown 学习笔记。

---

## 界面概览

```text
+---------------------------------------------------------------------------------------------------+
| [项目: repo (main @ 3a9f1c) v]  [+ 导入项目]  [引擎: Claude Code / Codex] [只读: ON]     [设置]    |
+-------------------+---------------------------------------------+---------------------------------+
| 文件树 / 知识板    | 对话与交互画布                               | 源码查看器 (Shiki 语法高亮)       |
| [文件] [已钉选(3)] |                                             | src/server/router.ts         [x]|
|                   |  U: 请求路由是如何从入口分发到 Handler 的？    |  38  export function match(req){|
| > src/            |  AI: [已读取 3 个文件]                       |  39    const url = parse(req)   |
|   > server/       |  +---------------------------------------+  | >40    for (const r of routes) {|
|     * router.ts   |  | [架构图 / 时序步进器 / 沙箱工具]  [钉选] |  |  41      if (r.test(url))       |
|       handler.ts  |  | [节点点击直跳源码]   [全屏]  [查看源码]  |  |  42        return r.exec(req)   |
|   package.json    |  +---------------------------------------+  |  43    }                        |
|                   |                                             |                                 |
|                   | [快捷导读] [模拟面试]  [@引用文件]   [发送]   |  --- 划选代码悬浮操作 ---        |
|                   |                                             |  [解释代码] [画执行流程图]       |
+-------------------+---------------------------------------------+---------------------------------+
```

---

## 快速开始

### 环境要求

- **Node.js** `>= 22`（LTS）与 `npm`
- **Git**（用于识别仓库信息与拉取 GitHub 项目）
- 本机至少安装并登录以下 CLI 之一：
  - [Claude Code CLI](https://code.claude.com/docs/en/headless)（`claude`）
  - [OpenAI Codex CLI](https://developers.openai.com/codex/noninteractive)（`codex`）
- *可选*：GitHub CLI（`gh`），用于免配置复用本机私有仓库凭据

### 安装与运行

```bash
# 1. 克隆仓库并安装依赖
git clone git@github.com:aimilet/repo-drill.git
cd repo-drill
npm install

# 2. 构建并单端口启动（推荐日常使用）
npm run build
npm start
```

启动后在浏览器访问 `http://127.0.0.1:3721`。首次进入可在右上角**设置**中查看本机 `git` / `gh` / `claude` / `codex` 环境检测结果，并配置默认克隆工作目录。

### 开发模式

分别在两个终端启动后端（监听 `127.0.0.1:3721`）和前端 Vite 开发服务器（监听 `127.0.0.1:5173`，自动代理 `/api` 与 `/sandbox-libs`）：

```bash
# 终端 1：启动服务端（热重载）
npm run dev:server

# 终端 2：启动前端开发服务
npm run dev:web
```

### 环境变量

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `PORT` | `3721` | 本地服务监听端口 |
| `HOST` | `127.0.0.1` | 本地服务监听地址 |
| `CODELEARN_DATA_DIR` | `<repo>/data` | SQLite 数据库与本地配置存储目录 |

### 类型检查与测试

```bash
npm run typecheck
npm test
```

---

## 技术栈与目录结构

全栈 TypeScript（`npm workspaces` Monorepo），无需本地 C++ 原生编译：

- **前端（`packages/web`）**：React 18 + Vite 5 + Tailwind CSS + Zustand + Shiki + `@xyflow/react` + ECharts + Mermaid + Marked / DOMPurify
- **后端（`packages/server`）**：Node.js 22 + Fastify 4 + `sql.js`（WASM SQLite）+ SSE 流式推送
- **共享层（`packages/shared`）**：前后端共享领域类型、SSE 事件协议与原生 Widget Zod Schema

```text
.
├── docs/
│   ├── plan.md                 # 整体架构与详细设计文档
│   └── todo.csv                # 分期任务清单
├── packages/
│   ├── shared/                 # 共享类型定义与 Widget Zod Schema
│   ├── server/                 # Fastify 服务、SQLite 存储、CLI 适配器与路由
│   └── web/                    # React 三栏工作台与双轨可视化组件
└── package.json
```

---

## 安全与隐私设计

- **数据不出本机**：对话记录、钉选卡片与配置均保存在本地 `data/` 目录，直接通过本机 CLI 与模型通信。
- **隔离沙箱**：`interactive-html` 强制使用 `sandbox="allow-scripts"`（禁用 `allow-same-origin`），叠加严格 CSP（`connect-src 'none'`）与宿主 `postMessage` 来源及动作白名单校验。
- **防注入与越权**：所有 `git` / `claude` / `codex` 子进程均通过 `spawn(..., { shell: false })` 调用；文件接口校验 `realpath` 边界防止路径穿越；Git 分支与 URL 严格白名单校验。
- **凭据最小暴露**：GitHub PAT 仅以 `0600` 权限落盘且接口脱敏；克隆鉴权通过临时 `GIT_ASKPASS` 传递并在结束后立即清理。

---

## 路线图

- [x] 本地目录导入与 GitHub 仓库浅克隆、分支切换与同步
- [x] Claude Code & OpenAI Codex 纯 CLI 只读直连与流式事件归一化
- [x] 三栏联动工作台、Shiki 源码高亮、划选追问与 `@文件` 引用
- [x] 双轨可视化引擎（7 类原生组件 + `interactive-html` 隔离沙箱与一键 AI 修复）
- [x] 知识板卡片钉选持久化与 Markdown 导出
- [x] 项目实战模拟面试模式（盲听口述驱动、源码后台验真、五维雷达复盘报告）
- [ ] Codex 升级接入 `codex app-server` 常驻 JSON-RPC 协议
- [ ] 内置本地 MCP Server，对齐 MCP Apps 标准提供强校验组件工具
- [ ] 基于 `git worktree` 的隔离实验性改代码模式
- [ ] GitHub 个人仓库与 Star 列表一键检索导入

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
