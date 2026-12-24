/**
 * 前后端共享核心领域类型与事件协议定义。
 * 与 packages/server 的路由/适配器及 packages/web 的状态管理/SSE 消费层共同遵守本契约。
 */

/** 支持的底层本地 CLI 引擎类型 */
export type AgentEngine = 'claude' | 'codex';

/** 讲解风格深度：通俗入门 / 架构与选型 / 源码深挖 */
export type LearningStyle = 'plain' | 'architecture' | 'code';

/** 会话运行模式：自由学习模式或项目模拟面试模式 */
export type SessionMode = 'learn' | 'interview';

/** 模拟面试考察视角 */
export type InterviewFocus = 'architecture' | 'code' | 'comprehensive';

/** 模拟面试难度档位 */
export type InterviewDifficulty = 'gentle' | 'standard' | 'hard';

/** 模拟面试开场配置 */
export interface InterviewConfig {
  focus: InterviewFocus;
  difficulty: InterviewDifficulty;
  questionCount: 3 | 5 | 8;
  targetScope?: string;
  /** 可选：目标岗位 JD、公司风格或参考面经考点/链接 */
  referenceContext?: string;
}

/** 项目来源类型 */
export type ProjectSourceType = 'local' | 'github';

/** GitHub 鉴权来源模式 */
export type GithubAuthMode = 'auto' | 'gh' | 'pat' | 'none';

/** 组件渲染轨道：原生内置组件或安全沙箱 HTML 小工具 */
export type WidgetMode = 'native' | 'sandbox';

/** 支持的原生组件类型标识 */
export type NativeWidgetKind =
  | 'architecture-graph'
  | 'sequence-stepper'
  | 'code-walkthrough'
  | 'quiz'
  | 'chart'
  | 'mermaid'
  | 'interview-report';

/** 所有可识别的组件类型标识 */
export type WidgetKind = NativeWidgetKind | 'interactive-html';

/** 已导入的学习项目信息 */
export interface ProjectDTO {
  id: string;
  name: string;
  sourceType: ProjectSourceType;
  localPath: string;
  repoUrl: string | null;
  defaultBranch: string | null;
  currentRef: string | null;
  isGitRepo: boolean;
  createdAt: string;
  updatedAt: string;
}

/** 底层 CLI 推理阶段标识（含上下文自动压缩状态） */
export type AgentStatusPhase = 'thinking' | 'reading' | 'writing' | 'compacting';

/** 单轮对话的 Token 消耗与当前上下文窗口占用快照 */
export interface AgentUsage {
  inputTokens?: number;
  outputTokens?: number;
  /** 本轮结束时单次请求的真实上下文占用（Token 数） */
  contextTokens?: number;
  /** 底层模型上下文窗口上限（仅在 CLI 明确上报时填充） */
  contextWindow?: number;
}

/** 底层 CLI 触发上下文压缩后的边界元信息 */
export interface ContextCompactionInfo {
  trigger?: 'auto' | 'manual';
  preTokens?: number;
  postTokens?: number;
}

/** 项目下的单条学习或模拟面试会话 */
export interface SessionDTO {
  id: string;
  projectId: string;
  title: string;
  engine: AgentEngine;
  mode: SessionMode;
  interviewConfig: InterviewConfig | null;
  externalSessionId: string | null;
  readOnly: boolean;
  lastContextTokens: number | null;
  contextWindow: number | null;
  createdAt: string;
  updatedAt: string;
}

/** CLI 工具调用活动记录（用于在对话流折叠展示 AI 读取了哪些源码） */
export interface ToolActivityItem {
  id: string;
  tool: string;
  target?: string;
  status: 'running' | 'done';
}

/** 对话消息中提取出的单个交互组件块 */
export interface WidgetBlockDTO {
  id: string;
  mode: WidgetMode;
  kind: WidgetKind;
  payload: string;
  complete: boolean;
}

/** 对话消息记录 */
export interface MessageDTO {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  contentMarkdown: string;
  toolLogs: ToolActivityItem[];
  widgets: WidgetBlockDTO[];
  createdAt: string;
}

/** 钉选到项目知识板的交互卡片 */
export interface PinnedWidgetDTO {
  id: string;
  projectId: string;
  sessionId: string | null;
  messageId: string | null;
  title: string;
  mode: WidgetMode;
  kind: WidgetKind;
  payload: string;
  createdAt: string;
}

/** 单个本机命令行工具的可用性检测结果 */
export interface EnvToolStatus {
  name: 'git' | 'gh' | 'claude' | 'codex';
  available: boolean;
  version: string | null;
  hint: string | null;
}

/** 环境检测汇总结果 */
export interface EnvCheckResult {
  checkedAt: string;
  tools: Record<'git' | 'gh' | 'claude' | 'codex', EnvToolStatus>;
}

/** 全局设置（PAT 仅回传脱敏状态，不回显明文） */
export interface AppSettingsDTO {
  workspaceRoot: string;
  defaultEngine: AgentEngine;
  defaultReadOnly: boolean;
  defaultLearningStyle: LearningStyle;
  githubAuthMode: GithubAuthMode;
  hasGithubPat: boolean;
  githubPatPreview: string | null;
}

/** 目录树节点（按层懒加载） */
export interface FileTreeNode {
  name: string;
  path: string;
  type: 'file' | 'directory';
  size?: number;
}

/** 源码文件只读内容响应 */
export interface FileContentDTO {
  path: string;
  language: string;
  content: string;
  lineCount: number;
  size: number;
  truncated: boolean;
}

/** Git 分支与 Tag 列表响应 */
export interface GitRefsDTO {
  currentRef: string | null;
  branches: string[];
  tags: string[];
}

/** 后端推送给前端的统一 Agent SSE 事件协议 */
export type AgentEvent =
  | { type: 'session_ready'; sessionId: string; externalSessionId?: string; engine: AgentEngine }
  | { type: 'status'; phase: AgentStatusPhase; detail?: string }
  | ({ type: 'context_compacted' } & ContextCompactionInfo)
  | { type: 'tool_activity'; id: string; tool: string; target?: string; status: 'running' | 'done' }
  | { type: 'text_delta'; delta: string }
  | { type: 'widget_start'; id: string; mode: WidgetMode; kind: WidgetKind }
  | { type: 'widget_delta'; id: string; chunk: string }
  | { type: 'widget_end'; id: string }
  | { type: 'turn_complete'; messageId: string; usage?: AgentUsage }
  | { type: 'error'; code: string; message: string };

/** GitHub 仓库克隆 SSE 进度事件 */
export type CloneProgressEvent =
  | { type: 'progress'; stage: string; message: string }
  | { type: 'done'; project: ProjectDTO }
  | { type: 'error'; message: string };
