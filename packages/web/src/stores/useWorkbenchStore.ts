/**
 * 工作台全局状态管理（Zustand）。
 * 统一协调项目切换、多会话管理、流式对话与组件增量更新、右侧源码查看器联动及知识板钉选。
 */

import type {
  AgentEngine,
  AgentStatusPhase,
  AppSettingsDTO,
  EnvCheckResult,
  FileContentDTO,
  InterviewConfig,
  LearningStyle,
  MessageDTO,
  PinnedWidgetDTO,
  ProjectDTO,
  SessionDTO,
  SessionMode,
  ToolActivityItem,
  WidgetBlockDTO,
  WidgetKind,
  WidgetMode,
} from '@codelearn/shared';
import { create } from 'zustand';
import { api } from '../lib/api';
import { splitPathAndLineRange } from '../lib/markdownCitations';

interface CodePanelState {
  open: boolean;
  loading: boolean;
  error: string | null;
  file: FileContentDTO | null;
  highlightStart: number | null;
  highlightEnd: number | null;
}

interface StreamingState {
  active: boolean;
  sessionId: string | null;
  startedAt: number | null;
  statusPhase: AgentStatusPhase;
  statusDetail: string | null;
  compactionNotice: string | null;
  markdown: string;
  tools: ToolActivityItem[];
  widgets: WidgetBlockDTO[];
  error: string | null;
}

/** 格式化压缩边界提示文案（如：已自动压缩历史上下文（162k → 18k）） */
function formatCompactionNotice(preTokens?: number, postTokens?: number): string {
  const fmt = (n: number) =>
    n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : String(n);
  if (preTokens && postTokens) {
    return `已自动压缩历史上下文（${fmt(preTokens)} → ${fmt(postTokens)}）`;
  }
  if (preTokens) {
    return `已自动压缩历史上下文（压缩前 ${fmt(preTokens)}）`;
  }
  return '已自动压缩历史上下文，继续当前对话';
}

interface WorkbenchStore {
  env: EnvCheckResult | null;
  settings: AppSettingsDTO | null;
  learningStyle: LearningStyle;
  closedBookMode: boolean;
  projects: ProjectDTO[];
  activeProjectId: string | null;
  sessions: SessionDTO[];
  activeSessionId: string | null;
  messages: MessageDTO[];
  pins: PinnedWidgetDTO[];
  codePanel: CodePanelState;
  streaming: StreamingState;
  streamAbortController: AbortController | null;
  toast: string | null;

  bootstrap: () => Promise<void>;
  refreshEnv: () => Promise<void>;
  setLearningStyle: (style: LearningStyle) => void;
  setClosedBookMode: (enabled: boolean) => void;
  updateSettings: (patch: Parameters<typeof api.updateSettings>[0]) => Promise<void>;
  selectProject: (projectId: string) => Promise<void>;
  onProjectAdded: (project: ProjectDTO) => Promise<void>;
  removeProject: (projectId: string) => Promise<void>;
  replaceProjectMeta: (project: ProjectDTO) => void;
  createSession: (
    engine: AgentEngine,
    readOnly: boolean,
    title?: string,
    options?: { mode?: SessionMode; interviewConfig?: InterviewConfig },
  ) => Promise<SessionDTO | null>;
  startInterview: (input: { engine: AgentEngine; config: InterviewConfig }) => Promise<void>;
  remediateWeakPoint: (topic: string, studyPrompt: string) => Promise<void>;
  switchEngine: (engine: AgentEngine) => Promise<void>;
  selectSession: (sessionId: string) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  sendPrompt: (prompt: string) => Promise<void>;
  abortStream: () => Promise<void>;
  openFile: (filePath: string, startLine?: number, endLine?: number) => Promise<void>;
  closeCodePanel: () => void;
  pinWidget: (input: {
    title: string;
    mode: WidgetMode;
    kind: WidgetKind;
    payload: string;
    messageId?: string | null;
  }) => Promise<void>;
  deletePin: (pinId: string) => Promise<void>;
  showToast: (msg: string) => void;
}

const initialCodePanel: CodePanelState = {
  open: false,
  loading: false,
  error: null,
  file: null,
  highlightStart: null,
  highlightEnd: null,
};

const initialStreaming: StreamingState = {
  active: false,
  sessionId: null,
  startedAt: null,
  statusPhase: 'thinking',
  statusDetail: null,
  compactionNotice: null,
  markdown: '',
  tools: [],
  widgets: [],
  error: null,
};

export const useWorkbenchStore = create<WorkbenchStore>((set, get) => ({
  env: null,
  settings: null,
  learningStyle: 'plain',
  closedBookMode: true,
  projects: [],
  activeProjectId: null,
  sessions: [],
  activeSessionId: null,
  messages: [],
  pins: [],
  codePanel: initialCodePanel,
  streaming: initialStreaming,
  streamAbortController: null,
  toast: null,

  showToast(msg) {
    set({ toast: msg });
    window.setTimeout(() => {
      if (get().toast === msg) {
        set({ toast: null });
      }
    }, 2800);
  },

  async bootstrap() {
    const [env, settings, projects] = await Promise.all([
      api.checkEnv(),
      api.getSettings(),
      api.listProjects(),
    ]);
    set({ env, settings, learningStyle: settings.defaultLearningStyle, projects });
    if (projects.length > 0) {
      await get().selectProject(projects[0].id);
    }
  },

  async refreshEnv() {
    const env = await api.checkEnv();
    set({ env });
  },

  setLearningStyle(style) {
    set({ learningStyle: style });
  },

  setClosedBookMode(enabled) {
    set((state) => ({
      closedBookMode: enabled,
      codePanel: enabled ? { ...state.codePanel, open: false } : state.codePanel,
    }));
  },

  async updateSettings(patch) {
    const updated = await api.updateSettings(patch);
    set({ settings: updated, learningStyle: updated.defaultLearningStyle });
    get().showToast('设置已保存');
  },

  async selectProject(projectId) {
    if (get().streaming.active) {
      await get().abortStream();
    }
    set({
      activeProjectId: projectId,
      sessions: [],
      activeSessionId: null,
      messages: [],
      pins: [],
      codePanel: initialCodePanel,
      streaming: initialStreaming,
    });

    const [sessions, pins] = await Promise.all([
      api.listSessions(projectId),
      api.listPins(projectId),
    ]);
    set({ sessions, pins });

    if (sessions.length > 0) {
      await get().selectSession(sessions[0].id);
    } else {
      const settings = get().settings;
      const engine = settings?.defaultEngine ?? 'claude';
      const readOnly = settings?.defaultReadOnly ?? true;
      await get().createSession(engine, readOnly);
    }
  },

  async onProjectAdded(project) {
    set((state) => ({
      projects: [project, ...state.projects.filter((p) => p.id !== project.id)],
    }));
    await get().selectProject(project.id);
    get().showToast(`已打开项目：${project.name}`);
  },

  async removeProject(projectId) {
    await api.deleteProject(projectId);
    const remaining = get().projects.filter((p) => p.id !== projectId);
    set({ projects: remaining });
    if (get().activeProjectId === projectId) {
      if (remaining.length > 0) {
        await get().selectProject(remaining[0].id);
      } else {
        set({
          activeProjectId: null,
          sessions: [],
          activeSessionId: null,
          messages: [],
          pins: [],
          codePanel: initialCodePanel,
        });
      }
    }
  },

  replaceProjectMeta(project) {
    set((state) => ({
      projects: state.projects.map((p) => (p.id === project.id ? project : p)),
    }));
  },

  async createSession(engine, readOnly, title, options) {
    const projectId = get().activeProjectId;
    if (!projectId) return null;
    const session = await api.createSession(projectId, engine, readOnly, title, options);
    set((state) => ({
      sessions: [session, ...state.sessions],
      activeSessionId: session.id,
      messages: [],
      streaming: initialStreaming,
    }));
    return session;
  },

  async startInterview({ engine, config }) {
    if (get().streaming.active) {
      await get().abortStream();
    }
    // 开启闭卷并收起右侧源码面板，还原真实面试状态
    set((state) => ({
      closedBookMode: true,
      codePanel: { ...state.codePanel, open: false },
    }));
    const session = await get().createSession(engine, true, undefined, {
      mode: 'interview',
      interviewConfig: config,
    });
    if (!session) return;

    const scopeNote = config.targetScope ? `（请重点围绕 \`${config.targetScope}\` 模块展开）` : '';
    const refNote = config.referenceContext ? '，并结合我补充的岗位偏好与参考面经考点追问' : '';
    const openingPrompt =
      config.focus === 'comprehensive'
        ? `你好面试官，我已准备好开始本次模拟面试${scopeNote}。请按真实一线技术面试的盲听节奏，先让我口述项目背景与核心设计，再顺着我的回答结合工程权衡与底层原理逐层追问${refNote}。请直接提出第 1 题。`
        : `你好面试官，我已准备好开始本次模拟面试${scopeNote}。请简要说明本场面试节奏${refNote}，并直接提出第 1 题。`;
    await get().sendPrompt(openingPrompt);
  },

  async remediateWeakPoint(topic, studyPrompt) {
    if (get().streaming.active) {
      await get().abortStream();
    }
    const { sessions, activeSessionId, settings } = get();
    const current = sessions.find((s) => s.id === activeSessionId);
    const preferredEngine = current?.engine ?? settings?.defaultEngine ?? 'claude';
    // 优先复用当前项目最近一条学习会话，避免产生过多碎片会话
    const existingLearn =
      sessions.find((s) => s.mode === 'learn' && s.engine === preferredEngine) ??
      sessions.find((s) => s.mode === 'learn');

    if (existingLearn) {
      await get().selectSession(existingLearn.id);
    } else {
      await get().createSession(preferredEngine, settings?.defaultReadOnly ?? true);
    }
    get().showToast(`已切回学习模式，为你补课：${topic}`);
    await get().sendPrompt(
      `我在刚才的项目模拟面试里暴露了薄弱点「${topic}」。${studyPrompt}\n请结合项目真实代码，用通俗易懂的方式配合可视化图解帮我彻底吃透这个点。`,
    );
  },

  async switchEngine(engine) {
    const { sessions, activeSessionId, settings, streaming } = get();
    if (streaming.active) {
      await get().abortStream();
    }
    const current = sessions.find((s) => s.id === activeSessionId);
    if (current?.engine === engine && current.mode === 'learn') return;

    const existing = sessions.find((s) => s.engine === engine && s.mode === 'learn');
    if (existing) {
      await get().selectSession(existing.id);
    } else {
      await get().createSession(engine, settings?.defaultReadOnly ?? true);
    }
    get().showToast(`已切换至 ${engine === 'claude' ? 'Claude Code' : 'OpenAI Codex'}`);
  },

  async selectSession(sessionId) {
    if (get().streaming.active && get().streaming.sessionId !== sessionId) {
      await get().abortStream();
    }
    const targetSession = get().sessions.find((s) => s.id === sessionId);
    const messages = await api.listMessages(sessionId);
    set((state) => ({
      activeSessionId: sessionId,
      messages,
      streaming: initialStreaming,
      codePanel:
        targetSession?.mode === 'interview' && state.closedBookMode
          ? { ...state.codePanel, open: false }
          : state.codePanel,
    }));
  },

  async deleteSession(sessionId) {
    await api.deleteSession(sessionId);
    const remaining = get().sessions.filter((s) => s.id !== sessionId);
    set({ sessions: remaining });
    if (get().activeSessionId === sessionId) {
      if (remaining.length > 0) {
        await get().selectSession(remaining[0].id);
      } else {
        set({ activeSessionId: null, messages: [] });
      }
    }
  },

  async sendPrompt(rawPrompt) {
    const prompt = rawPrompt.trim();
    if (!prompt) return;

    let sessionId = get().activeSessionId;
    if (!sessionId) {
      const settings = get().settings;
      const created = await get().createSession(
        settings?.defaultEngine ?? 'claude',
        settings?.defaultReadOnly ?? true,
      );
      if (!created) return;
      sessionId = created.id;
    }

    const optimisticUserMsg: MessageDTO = {
      id: `local_${Date.now()}`,
      sessionId,
      role: 'user',
      contentMarkdown: prompt,
      toolLogs: [],
      widgets: [],
      createdAt: new Date().toISOString(),
    };

    const controller = new AbortController();
    const learningStyle = get().learningStyle;
    set((state) => ({
      messages: [...state.messages, optimisticUserMsg],
      streamAbortController: controller,
      streaming: {
        active: true,
        sessionId,
        startedAt: Date.now(),
        statusPhase: 'thinking',
        statusDetail: '正在启动本地 CLI 并读取项目上下文',
        compactionNotice: null,
        markdown: '',
        tools: [],
        widgets: [],
        error: null,
      },
    }));

    try {
      await api.sendMessageStream(
        sessionId,
        prompt,
        learningStyle,
        (evt) => {
          set((state) => {
            const st = state.streaming;
            if (evt.type === 'status') {
              return {
                streaming: {
                  ...st,
                  statusPhase: evt.phase,
                  statusDetail: evt.detail ?? null,
                },
              };
            }
            if (evt.type === 'context_compacted') {
              const notice = formatCompactionNotice(evt.preTokens, evt.postTokens);
              return {
                streaming: {
                  ...st,
                  compactionNotice: notice,
                },
                sessions:
                  typeof evt.postTokens === 'number' && evt.postTokens > 0
                    ? state.sessions.map((s) =>
                        s.id === sessionId ? { ...s, lastContextTokens: evt.postTokens! } : s,
                      )
                    : state.sessions,
              };
            }
            if (evt.type === 'turn_complete' && evt.usage) {
              const nextTokens = evt.usage.contextTokens;
              const nextWindow = evt.usage.contextWindow;
              if (nextTokens !== undefined || nextWindow !== undefined) {
                return {
                  sessions: state.sessions.map((s) =>
                    s.id === sessionId
                      ? {
                          ...s,
                          lastContextTokens: nextTokens ?? s.lastContextTokens,
                          contextWindow: nextWindow ?? s.contextWindow,
                        }
                      : s,
                  ),
                };
              }
              return state;
            }
            if (evt.type === 'text_delta') {
              return {
                streaming: {
                  ...st,
                  statusPhase: 'writing',
                  markdown: st.markdown + evt.delta,
                },
              };
            }
            if (evt.type === 'tool_activity') {
              const exists = st.tools.some((t) => t.id === evt.id);
              const tools = exists
                ? st.tools.map((t) =>
                    t.id === evt.id
                      ? {
                          ...t,
                          tool: evt.tool === 'Tool' ? t.tool : evt.tool,
                          target: evt.target ?? t.target,
                          status: evt.status,
                        }
                      : t,
                  )
                : [...st.tools, { id: evt.id, tool: evt.tool, target: evt.target, status: evt.status }];
              return { streaming: { ...st, tools } };
            }
            if (evt.type === 'widget_start') {
              return {
                streaming: {
                  ...st,
                  widgets: [
                    ...st.widgets,
                    { id: evt.id, mode: evt.mode, kind: evt.kind, payload: '', complete: false },
                  ],
                },
              };
            }
            if (evt.type === 'widget_delta') {
              return {
                streaming: {
                  ...st,
                  widgets: st.widgets.map((w) =>
                    w.id === evt.id ? { ...w, payload: w.payload + evt.chunk } : w,
                  ),
                },
              };
            }
            if (evt.type === 'widget_end') {
              return {
                streaming: {
                  ...st,
                  widgets: st.widgets.map((w) => (w.id === evt.id ? { ...w, complete: true } : w)),
                },
              };
            }
            if (evt.type === 'error') {
              return { streaming: { ...st, error: evt.message } };
            }
            return state;
          });
        },
        controller.signal,
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        set((state) => ({
          streaming: {
            ...state.streaming,
            error: err instanceof Error ? err.message : String(err),
          },
        }));
      }
    } finally {
      const latestError = get().streaming.error;
      const latestCompactionNotice = get().streaming.compactionNotice;
      const projectId = get().activeProjectId;
      // 刷新数据库中的完整消息与更新后的会话标题/externalSessionId/上下文用量
      const [messages, sessions] = await Promise.all([
        api.listMessages(sessionId),
        projectId ? api.listSessions(projectId) : Promise.resolve(get().sessions),
      ]);
      set({
        messages,
        sessions,
        streamAbortController: null,
        streaming: { ...initialStreaming, error: latestError },
      });
      if (latestCompactionNotice && !latestError) {
        get().showToast(latestCompactionNotice);
      }
    }
  },

  async abortStream() {
    const { streaming, streamAbortController } = get();
    if (streaming.sessionId) {
      await api.abortSession(streaming.sessionId).catch(() => {});
    }
    streamAbortController?.abort();
    set({ streamAbortController: null, streaming: initialStreaming });
  },

  async openFile(filePath, startLine, endLine) {
    const projectId = get().activeProjectId;
    if (!projectId) return;

    // 统一兼容调用方直接传入带行号后缀的路径（如 "src/api.ts:12-35" 或 "src/api.ts#L12"）
    const parsed = splitPathAndLineRange(filePath);
    const targetPath = parsed.pathPart;
    const resolvedStart = startLine ?? parsed.startLine;
    const resolvedEnd = endLine ?? parsed.endLine ?? resolvedStart;

    const currentSession = get().sessions.find((s) => s.id === get().activeSessionId);
    if (currentSession?.mode === 'interview' && get().closedBookMode) {
      set({ closedBookMode: false });
      get().showToast('已临时关闭闭卷模式，展示源码对照');
    }
    set((state) => ({
      codePanel: {
        ...state.codePanel,
        open: true,
        loading: true,
        error: null,
        highlightStart: resolvedStart ?? null,
        highlightEnd: resolvedEnd ?? null,
      },
    }));
    try {
      const file = await api.readFile(projectId, targetPath);
      set({
        codePanel: {
          open: true,
          loading: false,
          error: null,
          file,
          highlightStart: resolvedStart ?? null,
          highlightEnd: resolvedEnd ?? null,
        },
      });
    } catch (err) {
      set({
        codePanel: {
          open: true,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
          file: null,
          highlightStart: null,
          highlightEnd: null,
        },
      });
    }
  },

  closeCodePanel() {
    set((state) => ({ codePanel: { ...state.codePanel, open: false } }));
  },

  async pinWidget(input) {
    const projectId = get().activeProjectId;
    if (!projectId) return;
    const pin = await api.createPin(projectId, {
      sessionId: get().activeSessionId,
      messageId: input.messageId ?? null,
      title: input.title,
      mode: input.mode,
      kind: input.kind,
      payload: input.payload,
    });
    set((state) => ({ pins: [pin, ...state.pins] }));
    get().showToast(`已钉选到知识板：${pin.title}`);
  },

  async deletePin(pinId) {
    await api.deletePin(pinId);
    set((state) => ({ pins: state.pins.filter((p) => p.id !== pinId) }));
    get().showToast('已移除钉选卡片');
  },
}));
