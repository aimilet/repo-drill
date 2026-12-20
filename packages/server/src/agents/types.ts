/**
 * 底层 CLI Agent 适配器统一接口定义。
 * 由 claudeAdapter、codexAdapter 实现，并由 agentManager 与 sessionRoutes 调用。
 */

import type {
  AgentEngine,
  InterviewConfig,
  LearningStyle,
  SessionMode,
  ToolActivityItem,
} from '@codelearn/shared';

export interface AgentTurnCallbacks {
  onExternalSessionId: (externalSessionId: string) => void;
  onStatus?: (phase: 'thinking' | 'reading' | 'writing', detail?: string) => void;
  onToolActivity: (item: ToolActivityItem) => void;
  onTextDelta: (delta: string) => void;
  onComplete: (usage?: { inputTokens?: number; outputTokens?: number }) => void;
  onError: (code: string, message: string) => void;
}

export interface AgentTurnOptions {
  cwd: string;
  prompt: string;
  externalSessionId: string | null;
  readOnly: boolean;
  learningStyle: LearningStyle;
  sessionMode: SessionMode;
  interviewConfig: InterviewConfig | null;
  callbacks: AgentTurnCallbacks;
}

export interface RunningAgentTurn {
  abort: () => void;
  done: Promise<void>;
}

/** 统一本地 CLI 引擎适配器契约 */
export interface AgentAdapter {
  readonly engine: AgentEngine;
  runTurn: (options: AgentTurnOptions) => RunningAgentTurn;
}
