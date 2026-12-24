/**
 * 中间对话与交互可视化画布。
 * 提供顶部「引擎 + 讲解风格」快捷切换条、空白页四步学习路线引导、实时思考状态计时、
 * 折叠工具读取条、图文混排 WidgetRenderer、行内 `path:line` 跳转源码及 `@文件` 自动补全。
 */

import type {
  AgentStatusPhase,
  InterviewDifficulty,
  InterviewFocus,
  LearningStyle,
  ToolActivityItem,
  WidgetBlockDTO,
} from '@codelearn/shared';
import DOMPurify from 'dompurify';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Compass,
  Cpu,
  Eye,
  EyeOff,
  Gauge,
  GraduationCap,
  Layers,
  Loader2,
  Minimize2,
  Send,
  Sparkles,
  Square,
  Terminal,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { isExternalHref, parseFileCitation, renderCitationHtml } from '../lib/markdownCitations';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';
import { WidgetRenderer } from '../widgets/WidgetRenderer';

/** 讲解风格选项配置 */
const LEARNING_STYLES: Array<{ value: LearningStyle; label: string; desc: string }> = [
  { value: 'plain', label: '通俗易懂', desc: '大白话与类比，先讲清楚干什么和为什么' },
  { value: 'architecture', label: '架构与选型', desc: '聚焦分层设计、技术选型对比与权衡' },
  { value: 'code', label: '源码深挖', desc: '精确到文件、核心函数与代码行号' },
];

/** 四步系统学习路线（从产品需求到架构选型、业务流程，再到源码与自测） */
const ROADMAP_STEPS = [
  {
    step: '01',
    title: '需求与产品定位',
    subtitle: '它解决什么痛点？适合谁用？核心功能边界在哪？',
    prompt:
      '请先阅读项目文档和核心入口，用通俗易懂的话告诉我：1）这个项目要解决什么真实痛点、目标用户是谁；2）它最核心的 3~5 个功能是什么、刻意不做哪些事；3）用一张简明的对比表或示意图概括它的核心价值。',
  },
  {
    step: '02',
    title: '整体架构与技术选型',
    subtitle: '大模块怎么分层？为什么选这套技术栈而不是别的？',
    prompt:
      '请帮我从全局视角看懂这个项目的整体架构与技术选型：1）用 `widget:architecture-graph` 画一张层次分明的分层架构图（先划分 3~5 个宏观大模块 `groups`，按 `layer` 从上到下分层，每个大模块只放 2~4 个核心子模块）；2）讲清楚为什么选这套技术栈、数据库和通信方式，跟常见替代方案相比有什么取舍。',
  },
  {
    step: '03',
    title: '核心业务主流程',
    subtitle: '把一次最典型的用户操作拆成一步步看懂的动画',
    prompt:
      '请挑这个项目最核心、最典型的一条用户操作链路，用 `widget:sequence-stepper` 做成可单步播放的流程图，每一步用大白话说明“这一步干了什么、数据发生了什么变化”，并附上对应源码锚点供我按需查看。',
  },
  {
    step: '04',
    title: '互动实验或自测巩固',
    subtitle: '挑一个最关键的机制做个可操作小工具或出题检验',
    prompt:
      '挑出这个项目里最值得掌握的 1 个核心设计机制：先用大白话讲透原理，再生成一个可直接点选体验的 `widget:interactive-html` 小演示工具（或者用 `widget:quiz` 出 3 道检验理解的互动题）。',
  },
];

/** 面试视角与难度展示文案映射 */
const INTERVIEW_FOCUS_LABEL: Record<InterviewFocus, string> = {
  architecture: '架构与选型',
  code: '核心源码',
  comprehensive: '简历深挖',
};

const INTERVIEW_DIFFICULTY_LABEL: Record<InterviewDifficulty, string> = {
  gentle: '温和引导',
  standard: '标准面试',
  hard: '高压深挖',
};

/** 面试模式下的高频快捷指令 */
const INTERVIEW_QUICK_ACTIONS = [
  {
    label: '给我一点提示',
    prompt: '这道题我有点卡壳，请给我一点思考方向提示（不要直接泄露完整答案）。',
  },
  {
    label: '跳过本题看参考思路',
    prompt: '本题我先跳过，请给出这道题的精炼参考思路与关联源码锚点，然后直接进入下一题。',
  },
  {
    label: '往底层原理 / 故障深挖',
    prompt: '请顺着我刚才的回答，往底层原理（相关八股）或线上高并发、异常故障兜底场景再深挖追问一轮。',
  },
  {
    label: '结束面试并出复盘报告',
    prompt:
      '本场模拟面试到此结束。请停止继续出题，结合我本场实际回答过的题目，按协议输出一份完整的 `widget:interview-report` 复盘报告（含五维雷达评分、高频薄弱点与逐题参考思路）。',
  },
];

/** 底部紧凑快捷胶囊 */
const QUICK_CHIPS = [
  { label: '需求与产品定位', prompt: ROADMAP_STEPS[0].prompt },
  { label: '分层架构与选型', prompt: ROADMAP_STEPS[1].prompt },
  { label: '核心主流程步进', prompt: ROADMAP_STEPS[2].prompt },
  { label: '互动模拟 / 自测', prompt: ROADMAP_STEPS[3].prompt },
  {
    label: '核心源码导读',
    prompt:
      '我现在想开始看具体实现了，请用 `widget:code-walkthrough` 帮我挑出最值得先读的 3~5 个核心文件，按由浅入深的顺序带我读一遍。',
  },
];

/** 将 Token 数量格式化为紧凑可读文案（如 48k / 1.0M） */
function formatTokenShort(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}k`;
  }
  return String(tokens);
}

/** 顶部上下文占用胶囊：有窗口上限时展示进度条与百分比，无上限（如 Codex）仅展示单轮输入 Token 数 */
const ContextUsageBadge: React.FC<{
  contextTokens: number | null;
  contextWindow: number | null;
}> = ({ contextTokens, contextWindow }) => {
  if (contextTokens === null || contextTokens <= 0) {
    return null;
  }

  if (contextWindow !== null && contextWindow > 0) {
    const percent = Math.min(100, Math.round((contextTokens / contextWindow) * 100));
    const toneClass =
      percent >= 85
        ? 'border-rose-200 bg-rose-50 text-rose-700'
        : percent >= 70
          ? 'border-amber-200 bg-amber-50 text-amber-800'
          : 'border-slate-200 bg-slate-50 text-slate-600';
    const barClass =
      percent >= 85 ? 'bg-rose-500' : percent >= 70 ? 'bg-amber-500' : 'bg-blue-500';

    return (
      <div
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[11px] font-medium ${toneClass}`}
        title={`当前会话上下文约 ${contextTokens.toLocaleString()} / ${contextWindow.toLocaleString()} tokens（接近上限时底层 CLI 会自动压缩历史对话）`}
      >
        <Gauge className="h-3 w-3 shrink-0" />
        <span className="h-1.5 w-10 overflow-hidden rounded-full bg-black/10">
          <span
            className={`block h-full rounded-full transition-all ${barClass}`}
            style={{ width: `${Math.max(4, percent)}%` }}
          />
        </span>
        <span className="font-mono">
          {percent}% · {formatTokenShort(contextTokens)}/{formatTokenShort(contextWindow)}
        </span>
      </div>
    );
  }

  return (
    <div
      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600"
      title={`最近一轮输入上下文约 ${contextTokens.toLocaleString()} tokens（当前引擎未上报窗口上限）`}
    >
      <Gauge className="h-3 w-3 shrink-0 text-slate-400" />
      <span className="font-mono">上下文 {formatTokenShort(contextTokens)}</span>
    </div>
  );
};

/** 实时思考/查阅/自动压缩状态条（含耗时秒表，消除长思考与压缩等待期的卡顿感） */
const StreamingStatusBanner: React.FC<{
  phase: AgentStatusPhase;
  detail: string | null;
  startedAt: number | null;
}> = ({ phase, detail, startedAt }) => {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!startedAt) return;
    const update = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  const isCompacting = phase === 'compacting';
  const phaseLabel = isCompacting
    ? '正在自动压缩历史上下文'
    : phase === 'reading'
      ? '正在查阅项目资料'
      : phase === 'writing'
        ? '正在组织讲解与图解'
        : '正在深度思考';

  return (
    <div
      className={`mb-2.5 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
        isCompacting
          ? 'border-amber-200 bg-amber-50/90 text-amber-900'
          : 'border-blue-100 bg-blue-50/70 text-blue-800'
      }`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Loader2
          className={`h-3.5 w-3.5 shrink-0 animate-spin ${
            isCompacting ? 'text-amber-600' : 'text-blue-600'
          }`}
        />
        <span className="font-medium">{phaseLabel}</span>
        {detail && (
          <span
            className={`truncate font-mono text-[11px] ${
              isCompacting ? 'text-amber-700/90' : 'text-blue-600/80'
            }`}
          >
            · {detail}
          </span>
        )}
      </div>
      <span
        className={`shrink-0 font-mono text-[11px] ${
          isCompacting ? 'text-amber-700' : 'text-blue-600'
        }`}
      >
        {elapsedSec}s
      </span>
    </div>
  );
};

/** 折叠展示 CLI 工具读取活动条 */
const ToolActivityBar: React.FC<{ tools: ToolActivityItem[] }> = ({ tools }) => {
  const [expanded, setExpanded] = useState(false);
  if (tools.length === 0) return null;

  const runningCount = tools.filter((t) => t.status === 'running').length;

  return (
    <div className="mb-2.5 rounded-lg border border-slate-200 bg-slate-50/80 text-xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-1.5 text-slate-600 hover:text-slate-900"
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          {runningCount > 0 ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
          ) : (
            <Terminal className="h-3.5 w-3.5 text-slate-400" />
          )}
          {runningCount > 0
            ? `正在查阅项目文件（${tools.length} 项操作）...`
            : `已参考 ${tools.length} 处项目文件与配置`}
        </span>
        {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>
      {expanded && (
        <div className="space-y-1 border-t border-slate-200/80 px-3 py-2 font-mono text-[11px]">
          {tools.map((t) => (
            <div key={t.id} className="flex items-center gap-2 text-slate-600">
              {t.status === 'running' ? (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-blue-600" />
              ) : (
                <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" />
              )}
              <span className="font-semibold text-slate-700">{t.tool}</span>
              {t.target && <span className="truncate text-slate-500">{t.target}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

/** 渲染纯 Markdown 文本段，并将源码链接及行内 `path:line` 替换为可点击跳转右侧源码的按钮 */
const MarkdownSegment: React.FC<{ text: string }> = ({ text }) => {
  const openFile = useWorkbenchStore((s) => s.openFile);

  const sanitizedHtml = useMemo(() => {
    const rawHtml = renderCitationHtml(text);
    return DOMPurify.sanitize(rawHtml, { ADD_ATTR: ['target'] });
  }, [text]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.file-cite-btn');
    if (btn) {
      e.preventDefault();
      e.stopPropagation();
      const filePath = btn.dataset.file;
      if (!filePath) return;
      const startLine = btn.dataset.start ? Number(btn.dataset.start) : undefined;
      const endLine = btn.dataset.end ? Number(btn.dataset.end) : undefined;
      void openFile(filePath, startLine, endLine);
      return;
    }

    // 兜底拦截所有非外链的 <a> 点击，防止任何相对路径链接触发 SPA 导航刷新页面
    const anchor = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
    if (!anchor) return;
    const rawHref = anchor.getAttribute('href') ?? '';
    if (isExternalHref(rawHref)) return;

    e.preventDefault();
    const fallbackCitation = parseFileCitation(rawHref, { fromLinkHref: true });
    if (fallbackCitation) {
      void openFile(fallbackCitation.filePath, fallbackCitation.startLine, fallbackCitation.endLine);
    }
  };

  return (
    <div
      className="prose-learn"
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
    />
  );
};

/** 按 `[[WIDGET:<id>]]` 占位符交错渲染 Markdown 文本与实时交互组件 */
const RichAssistantContent: React.FC<{
  markdown: string;
  widgets: WidgetBlockDTO[];
  messageId?: string | null;
}> = ({ markdown, widgets, messageId }) => {
  const widgetMap = useMemo(() => {
    const map = new Map<string, WidgetBlockDTO>();
    for (const w of widgets) map.set(w.id, w);
    return map;
  }, [widgets]);

  const parts = useMemo(() => markdown.split(/(\[\[WIDGET:[A-Za-z0-9_-]+\]\])/g), [markdown]);
  const renderedIds = new Set<string>();

  return (
    <div>
      {parts.map((part, idx) => {
        const match = /^\[\[WIDGET:([A-Za-z0-9_-]+)\]\]$/.exec(part);
        if (match) {
          const w = widgetMap.get(match[1]);
          if (!w) return null;
          renderedIds.add(w.id);
          return <WidgetRenderer key={w.id} block={w} messageId={messageId} />;
        }
        if (!part.trim()) return null;
        return <MarkdownSegment key={idx} text={part} />;
      })}
      {widgets
        .filter((w) => !renderedIds.has(w.id))
        .map((w) => (
          <WidgetRenderer key={w.id} block={w} messageId={messageId} />
        ))}
    </div>
  );
};

export const ChatPanel: React.FC<{
  onOpenImport: () => void;
  onOpenInterview: () => void;
}> = ({ onOpenImport, onOpenInterview }) => {
  const activeProjectId = useWorkbenchStore((s) => s.activeProjectId);
  const projects = useWorkbenchStore((s) => s.projects);
  const sessions = useWorkbenchStore((s) => s.sessions);
  const activeSessionId = useWorkbenchStore((s) => s.activeSessionId);
  const learningStyle = useWorkbenchStore((s) => s.learningStyle);
  const setLearningStyle = useWorkbenchStore((s) => s.setLearningStyle);
  const closedBookMode = useWorkbenchStore((s) => s.closedBookMode);
  const setClosedBookMode = useWorkbenchStore((s) => s.setClosedBookMode);
  const switchEngine = useWorkbenchStore((s) => s.switchEngine);
  const messages = useWorkbenchStore((s) => s.messages);
  const streaming = useWorkbenchStore((s) => s.streaming);
  const sendPrompt = useWorkbenchStore((s) => s.sendPrompt);
  const abortStream = useWorkbenchStore((s) => s.abortStream);

  const [input, setInput] = useState('');
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionFiles, setMentionFiles] = useState<string[]>([]);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const isInterview = activeSession?.mode === 'interview';
  const interviewCfg = activeSession?.interviewConfig ?? null;

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streaming.markdown.length, streaming.widgets.length]);

  useEffect(() => {
    if (!activeProjectId) {
      setMentionQuery(null);
      return;
    }
    const match = /(?:^|\s)@([^\s]*)$/.exec(input);
    if (!match) {
      setMentionQuery(null);
      setMentionFiles([]);
      return;
    }
    const q = match[1];
    setMentionQuery(q);
    let cancelled = false;
    api
      .searchFiles(activeProjectId, q)
      .then((files) => {
        if (!cancelled) setMentionFiles(files.slice(0, 8));
      })
      .catch(() => {
        if (!cancelled) setMentionFiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [input, activeProjectId]);

  const insertMentionFile = (filePath: string) => {
    setInput((prev) => prev.replace(/@[^\s]*$/, `\`${filePath}\` `));
    setMentionQuery(null);
    setMentionFiles([]);
  };

  const handleSubmit = () => {
    const trimmed = input.trim();
    if (!trimmed || streaming.active) return;
    setInput('');
    setMentionQuery(null);
    void sendPrompt(trimmed);
  };

  if (!activeProject) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center bg-slate-50 p-8 text-center">
        <div className="max-w-md space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-100 text-blue-600">
            <Sparkles className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-semibold text-slate-900">开始交互式学习一个编程项目</h1>
          <p className="text-sm leading-relaxed text-slate-600">
            导入本地目录（直接支持 Windows 路径）或远程 GitHub 仓库，让 Claude Code / Codex 用通俗易懂的语言与分层交互图解带你吃透它的需求、选型、架构与源码。
          </p>
          <button
            type="button"
            onClick={onOpenImport}
            className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-blue-700"
          >
            导入第一个项目
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-slate-50">
      {/* 顶部控制条：面试模式展示面试 HUD，学习模式展示引擎 + 讲解风格切换 */}
      {isInterview ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-indigo-200 bg-indigo-50/70 px-5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
              <GraduationCap className="h-3.5 w-3.5" />
              模拟面试中
            </span>
            {interviewCfg && (
              <>
                <span className="rounded-md bg-white/90 px-2 py-0.5 text-[11px] font-medium text-indigo-900 ring-1 ring-indigo-200">
                  {INTERVIEW_FOCUS_LABEL[interviewCfg.focus]} · {INTERVIEW_DIFFICULTY_LABEL[interviewCfg.difficulty]} · 共 {interviewCfg.questionCount} 题
                </span>
                {interviewCfg.targetScope && (
                  <span className="rounded-md bg-white/80 px-2 py-0.5 font-mono text-[11px] text-slate-600 ring-1 ring-slate-200">
                    范围: {interviewCfg.targetScope}
                  </span>
                )}
                {interviewCfg.referenceContext && (
                  <span
                    className="rounded-md bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700 ring-1 ring-violet-200"
                    title={interviewCfg.referenceContext}
                  >
                    已附参考面经
                  </span>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ContextUsageBadge
              contextTokens={activeSession?.lastContextTokens ?? null}
              contextWindow={activeSession?.contextWindow ?? null}
            />
            <button
              type="button"
              onClick={() => setClosedBookMode(!closedBookMode)}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                closedBookMode
                  ? 'bg-white text-indigo-800 ring-1 ring-indigo-200 hover:bg-indigo-100/60'
                  : 'bg-amber-100 text-amber-800 ring-1 ring-amber-300 hover:bg-amber-200/70'
              }`}
              title="闭卷模式下会自动隐藏右侧源码面板，随时可切换查阅"
            >
              {closedBookMode ? (
                <>
                  <EyeOff className="h-3.5 w-3.5" />
                  闭卷中
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" />
                  允许查源码
                </>
              )}
            </button>

            <button
              type="button"
              disabled={streaming.active}
              onClick={() => void sendPrompt(INTERVIEW_QUICK_ACTIONS[3].prompt)}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white shadow-xs hover:bg-indigo-700 disabled:opacity-40"
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              结束并出报告
            </button>
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white/90 px-5 py-2 text-xs">
          <div className="flex items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-slate-500">引擎：</span>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
              {(['claude', 'codex'] as const).map((eng) => {
                const active = activeSession?.engine === eng;
                return (
                  <button
                    key={eng}
                    type="button"
                    disabled={streaming.active}
                    onClick={() => void switchEngine(eng)}
                    className={`rounded-md px-2.5 py-0.5 text-[11px] font-medium transition ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {eng === 'claude' ? 'Claude Code' : 'Codex'}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-slate-500">讲解风格：</span>
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                {LEARNING_STYLES.map((st) => {
                  const active = learningStyle === st.value;
                  return (
                    <button
                      key={st.value}
                      type="button"
                      title={st.desc}
                      onClick={() => setLearningStyle(st.value)}
                      className={`rounded-md px-2.5 py-0.5 text-[11px] font-medium transition ${
                        active
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {st.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <ContextUsageBadge
              contextTokens={activeSession?.lastContextTokens ?? null}
              contextWindow={activeSession?.contextWindow ?? null}
            />
          </div>
        </div>
      )}

      {/* 对话消息滚动画布 */}
      <div className="flex-1 overflow-y-auto px-5 py-5">
        <div className="mx-auto max-w-3xl space-y-5">
          {messages.length === 0 && !streaming.active && isInterview && (
            <div className="rounded-2xl border border-indigo-200 bg-white p-6 text-center shadow-xs">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600">
                <GraduationCap className="h-5 w-5" />
              </div>
              <h2 className="mt-3 text-base font-semibold text-slate-900">模拟面试已就绪</h2>
              <p className="mt-1 text-xs text-slate-600">
                点击下方按钮通知面试官开始提问，每次只抛 1 题并结合你的回答逐层深挖。
              </p>
              <button
                type="button"
                onClick={() =>
                  void sendPrompt('你好面试官，我已准备好，请简要介绍规则并提出第 1 题。')
                }
                className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
              >
                开始第 1 题
              </button>
            </div>
          )}

          {messages.length === 0 && !streaming.active && !isInterview && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex items-center gap-2 text-blue-600">
                <Compass className="h-4 w-4" />
                <span className="text-xs font-semibold uppercase tracking-wide">推荐四步学习路线</span>
              </div>
              <h2 className="mt-1 text-base font-semibold text-slate-900">
                当前项目：{activeProject.name}
              </h2>
              <p className="mt-0.5 font-mono text-[11px] text-slate-400">{activeProject.localPath}</p>
              <p className="mt-2.5 text-xs leading-relaxed text-slate-600">
                建议按「先懂业务与定位 → 再看大模块架构与选型 → 跑通核心流程 → 最后按需钻源码」的顺序学，点击下方任意一步直接开始：
              </p>

              <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {ROADMAP_STEPS.map((item) => (
                  <button
                    key={item.step}
                    type="button"
                    onClick={() => void sendPrompt(item.prompt)}
                    className="group rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-left transition hover:border-blue-300 hover:bg-blue-50/60"
                  >
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-blue-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-700 group-hover:bg-blue-600 group-hover:text-white">
                        STEP {item.step}
                      </span>
                      <span className="text-xs font-semibold text-slate-800 group-hover:text-blue-900">
                        {item.title}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                      {item.subtitle}
                    </p>
                  </button>
                ))}
              </div>

              <div className="mt-4 flex items-center justify-between rounded-xl border border-indigo-100 bg-indigo-50/50 px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs text-indigo-900">
                  <GraduationCap className="h-4 w-4 text-indigo-600" />
                  <span>学完想检验真实掌握度？让 AI 围绕本项目真实代码对你发起连环追问。</span>
                </div>
                <button
                  type="button"
                  onClick={onOpenInterview}
                  className="shrink-0 rounded-lg bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700"
                >
                  开启模拟面试
                </button>
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={
                msg.role === 'user'
                  ? 'ml-auto max-w-[85%] rounded-2xl bg-blue-600 px-4 py-2.5 text-sm text-white shadow-xs'
                  : 'rounded-2xl border border-slate-200 bg-white p-4 shadow-xs'
              }
            >
              {msg.role === 'user' ? (
                <div className="whitespace-pre-wrap leading-relaxed">{msg.contentMarkdown}</div>
              ) : (
                <>
                  <ToolActivityBar tools={msg.toolLogs} />
                  <RichAssistantContent
                    markdown={msg.contentMarkdown}
                    widgets={msg.widgets}
                    messageId={msg.id}
                  />
                </>
              )}
            </div>
          ))}

          {/* 流式生成中的助手消息（带实时思考阶段 + 秒表） */}
          {streaming.active && (
            <div className="rounded-2xl border border-blue-200 bg-white p-4 shadow-xs">
              <StreamingStatusBanner
                phase={streaming.statusPhase}
                detail={streaming.statusDetail}
                startedAt={streaming.startedAt}
              />
              {streaming.compactionNotice && (
                <div className="mb-2.5 flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-[11px] font-medium text-amber-800">
                  <Minimize2 className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>{streaming.compactionNotice}</span>
                </div>
              )}
              <ToolActivityBar tools={streaming.tools} />
              {(streaming.markdown || streaming.widgets.length > 0) && (
                <RichAssistantContent markdown={streaming.markdown} widgets={streaming.widgets} />
              )}
            </div>
          )}

          {streaming.error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
              执行异常：{streaming.error}
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* 底部提问输入区 */}
      <div className="shrink-0 border-t border-slate-200 bg-white px-5 py-3">
        <div className="relative mx-auto max-w-3xl">
          {mentionQuery !== null && mentionFiles.length > 0 && (
            <div className="absolute bottom-full left-0 z-20 mb-2 max-h-48 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
              {mentionFiles.map((fp) => (
                <button
                  key={fp}
                  type="button"
                  onClick={() => insertMentionFile(fp)}
                  className="block w-full truncate rounded-lg px-3 py-1.5 text-left font-mono text-xs text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                >
                  {fp}
                </button>
              ))}
            </div>
          )}

          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {(isInterview ? INTERVIEW_QUICK_ACTIONS : QUICK_CHIPS).map((qp) => (
              <button
                key={qp.label}
                type="button"
                disabled={streaming.active}
                onClick={() => void sendPrompt(qp.prompt)}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] disabled:opacity-40 ${
                  isInterview
                    ? 'border-indigo-200 bg-indigo-50/60 text-indigo-700 hover:border-indigo-400 hover:bg-indigo-100/70'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700'
                }`}
              >
                {qp.label}
              </button>
            ))}
          </div>

          <div
            className={`flex items-end gap-2 rounded-xl border bg-white p-2 focus-within:ring-2 ${
              isInterview
                ? 'border-indigo-300 focus-within:border-indigo-500 focus-within:ring-indigo-100'
                : 'border-slate-300 focus-within:border-blue-500 focus-within:ring-blue-100'
            }`}
          >
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={
                isInterview
                  ? '像真实面试一样用自己的话作答（支持 @ 引用源码；Enter 提交回答，Shift+Enter 换行）...'
                  : '可以问产品需求、技术选型、架构设计或具体代码，支持 @ 引用文件...（Enter 发送，Shift+Enter 换行）'
              }
              className="max-h-40 min-h-[44px] flex-1 resize-none border-none bg-transparent px-1 py-0.5 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none"
            />
            {streaming.active ? (
              <button
                type="button"
                onClick={() => void abortStream()}
                className="inline-flex h-9 items-center gap-1 rounded-lg bg-rose-600 px-3 text-xs font-medium text-white hover:bg-rose-700"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                停止
              </button>
            ) : (
              <button
                type="button"
                disabled={!input.trim()}
                onClick={handleSubmit}
                className={`inline-flex h-9 items-center gap-1 rounded-lg px-3.5 text-xs font-medium text-white disabled:opacity-40 ${
                  isInterview
                    ? 'bg-indigo-600 hover:bg-indigo-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                <Send className="h-3.5 w-3.5" />
                {isInterview ? '提交回答' : '发送'}
              </button>
            )}
          </div>
        </div>
      </div>
    </main>
  );
};
