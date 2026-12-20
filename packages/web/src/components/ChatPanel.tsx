/**
 * 中间对话与交互可视化画布。
 * 负责渲染流式/历史消息、折叠展示 CLI 读取文件的工具记录、图文混排渲染 WidgetRenderer、
 * 点击行内 `path:line` 跳转源码、快捷学习指令以及 `@文件` 自动补全输入框。
 */

import type { ToolActivityItem, WidgetBlockDTO } from '@codelearn/shared';
import DOMPurify from 'dompurify';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Send,
  Sparkles,
  Square,
  Terminal,
} from 'lucide-react';
import { marked } from 'marked';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';
import { WidgetRenderer } from '../widgets/WidgetRenderer';

/** 面向陌生代码库的快捷导读指令 */
const QUICK_PROMPTS = [
  {
    label: '项目全景架构图',
    prompt:
      '请先阅读项目根目录和核心源码，用 `widget:architecture-graph` 画出这个项目的模块分层与调用关系图，并标注关键文件路径与行号。',
  },
  {
    label: '主入口启动链路',
    prompt:
      '请追踪这个项目的主入口启动流程，用 `widget:sequence-stepper` 按单步执行的方式拆解初始化与请求处理链路。',
  },
  {
    label: '核心源码导读顺序',
    prompt:
      '如果我是第一次阅读这个仓库，请用 `widget:code-walkthrough` 给出一份循序渐进的核心文件导读清单。',
  },
  {
    label: '核心机制互动自测',
    prompt:
      '基于当前项目最核心的 3 个设计机制，用 `widget:quiz` 出 3 道互动自测题（含代码片段与解析）来检验我的理解。',
  },
];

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
            ? `正在读取项目源码（${tools.length} 项操作）...`
            : `已执行 ${tools.length} 次源码检索/读取`}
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

/**
 * 渲染纯 Markdown 文本段，并将行内 `path/to/file.ext:line` 替换为可点击跳转右侧源码的按钮。
 */
const MarkdownSegment: React.FC<{ text: string }> = ({ text }) => {
  const openFile = useWorkbenchStore((s) => s.openFile);

  const sanitizedHtml = useMemo(() => {
    const rawHtml = marked.parse(text, { async: false, breaks: true }) as string;
    const clean = DOMPurify.sanitize(rawHtml);
    // 将行内 code 中的路径引用（如 `src/index.ts:42`）转换为带 data-file 属性的可点击按钮
    return clean.replace(
      /<code>([A-Za-z0-9_./-]+\.[A-Za-z0-9]+)(?::(\d+)(?:-(\d+))?)?<\/code>/g,
      (_full, filePath: string, startLine?: string, endLine?: string) => {
        if (!filePath.includes('/') && !/\.(ts|tsx|js|jsx|py|go|rs|java|json|md|css|html|yml|yaml|toml|sql)$/.test(filePath)) {
          return _full;
        }
        const label = startLine ? `${filePath}:${startLine}${endLine ? `-${endLine}` : ''}` : filePath;
        return `<button type="button" class="file-cite-btn" data-file="${filePath}" data-start="${startLine ?? ''}" data-end="${endLine ?? ''}">${label}</button>`;
      },
    );
  }, [text]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>('.file-cite-btn');
    if (!target) return;
    const filePath = target.dataset.file;
    if (!filePath) return;
    const startLine = target.dataset.start ? Number(target.dataset.start) : undefined;
    const endLine = target.dataset.end ? Number(target.dataset.end) : undefined;
    void openFile(filePath, startLine, endLine);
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
      {/* 兜底渲染未被占位符覆盖到的组件 */}
      {widgets
        .filter((w) => !renderedIds.has(w.id))
        .map((w) => (
          <WidgetRenderer key={w.id} block={w} messageId={messageId} />
        ))}
    </div>
  );
};

export const ChatPanel: React.FC<{ onOpenImport: () => void }> = ({ onOpenImport }) => {
  const activeProjectId = useWorkbenchStore((s) => s.activeProjectId);
  const projects = useWorkbenchStore((s) => s.projects);
  const messages = useWorkbenchStore((s) => s.messages);
  const streaming = useWorkbenchStore((s) => s.streaming);
  const sendPrompt = useWorkbenchStore((s) => s.sendPrompt);
  const abortStream = useWorkbenchStore((s) => s.abortStream);

  const [input, setInput] = useState('');
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionFiles, setMentionFiles] = useState<string[]>([]);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streaming.markdown.length, streaming.widgets.length]);

  // 检测输入框末尾是否正在输入 `@路径` 触发文件补全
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
            导入本地代码目录或远程 GitHub 仓库，直接驱动本机 Claude Code 或 Codex 阅读真实源码，并在对话中实时生成架构图、执行步进器与可操作实验小工具。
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
      {/* 对话消息滚动画布 */}
      <div className="flex-1 overflow-y-auto px-5 py-5">
        <div className="mx-auto max-w-3xl space-y-5">
          {messages.length === 0 && !streaming.active && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
              <h2 className="text-base font-semibold text-slate-900">
                当前学习项目：{activeProject.name}
              </h2>
              <p className="mt-1 font-mono text-xs text-slate-500">{activeProject.localPath}</p>
              <p className="mt-3 text-sm text-slate-600">
                直接提问任何源码问题，或点击下方快捷导读让 AI 生成可交互图解：
              </p>
              <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {QUICK_PROMPTS.map((qp) => (
                  <button
                    key={qp.label}
                    type="button"
                    onClick={() => void sendPrompt(qp.prompt)}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 transition hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-800"
                  >
                    {qp.label}
                  </button>
                ))}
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

          {/* 流式生成中的助手消息 */}
          {streaming.active && (
            <div className="rounded-2xl border border-blue-200 bg-white p-4 shadow-xs">
              <ToolActivityBar tools={streaming.tools} />
              {streaming.markdown || streaming.widgets.length > 0 ? (
                <RichAssistantContent markdown={streaming.markdown} widgets={streaming.widgets} />
              ) : (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                  正在调用本地 CLI 阅读项目源码并思考...
                </div>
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
          {/* @文件 补全弹窗 */}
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

          {/* 快捷指令胶囊 */}
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp.label}
                type="button"
                disabled={streaming.active}
                onClick={() => void sendPrompt(qp.prompt)}
                className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-40"
              >
                {qp.label}
              </button>
            ))}
          </div>

          <div className="flex items-end gap-2 rounded-xl border border-slate-300 bg-white p-2 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100">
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
              placeholder="输入源码学习问题，支持 @ 引用项目文件，也可要求生成交互模拟器或架构图...（Enter 发送，Shift+Enter 换行）"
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
                className="inline-flex h-9 items-center gap-1 rounded-lg bg-blue-600 px-3.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                发送
              </button>
            )}
          </div>
        </div>
      </div>
    </main>
  );
};
