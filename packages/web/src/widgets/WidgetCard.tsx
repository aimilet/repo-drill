/**
 * 交互组件统一卡片外框。
 * 提供标题栏、类型徽章、钉选到知识板、查看原始负载、真全屏预览（含 Esc 退出与全屏上下文透传）与异常一键修复按钮。
 */

import type { WidgetKind, WidgetMode } from '@codelearn/shared';
import { Code2, Loader2, Maximize2, Minimize2, Pin, Sparkles } from 'lucide-react';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';

const WidgetFullscreenContext = createContext(false);

/** 供子组件感知当前是否处于全屏模式以撑满视口高度 */
export function useWidgetFullscreen(): boolean {
  return useContext(WidgetFullscreenContext);
}

const KIND_LABELS: Record<WidgetKind, string> = {
  'architecture-graph': '架构依赖图',
  'sequence-stepper': '执行步进器',
  'code-walkthrough': '代码导读',
  quiz: '互动自测',
  chart: '统计图表',
  mermaid: 'Mermaid 图表',
  'interview-report': '面试复盘报告',
  'interactive-html': '交互沙箱工具',
};

interface WidgetCardProps {
  title: string;
  mode: WidgetMode;
  kind: WidgetKind;
  rawPayload: string;
  complete: boolean;
  messageId?: string | null;
  allowPin?: boolean;
  errorMessage?: string | null;
  onRequestFix?: () => void;
  children: React.ReactNode;
}

export const WidgetCard: React.FC<WidgetCardProps> = ({
  title,
  mode,
  kind,
  rawPayload,
  complete,
  messageId,
  allowPin = true,
  errorMessage,
  onRequestFix,
  children,
}) => {
  const [showSource, setShowSource] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const pinWidget = useWorkbenchStore((s) => s.pinWidget);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen]);

  const handlePin = async () => {
    await pinWidget({
      title,
      mode,
      kind,
      payload: rawPayload,
      messageId: messageId ?? null,
    });
  };

  const cardBody = (
    <WidgetFullscreenContext.Provider value={fullscreen}>
      <div
        className={
          fullscreen
            ? 'flex h-full w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl'
            : 'my-3 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm'
        }
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-3.5 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                mode === 'sandbox'
                  ? 'bg-violet-50 text-violet-700 ring-1 ring-violet-200'
                  : 'bg-blue-50 text-blue-700 ring-1 ring-blue-200'
              }`}
            >
              {KIND_LABELS[kind]}
            </span>
            <span className="truncate text-sm font-medium text-slate-800">{title}</span>
            {!complete && (
              <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                生成中
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {errorMessage && onRequestFix && (
              <button
                type="button"
                onClick={onRequestFix}
                className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-700 ring-1 ring-amber-200 hover:bg-amber-100"
                title="将错误信息发回 AI 自动修复"
              >
                <Sparkles className="h-3.5 w-3.5" />
                让 AI 修复
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowSource((v) => !v)}
              className={`rounded-md p-1.5 text-xs transition ${
                showSource
                  ? 'bg-slate-200 text-slate-900'
                  : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-800'
              }`}
              title="切换查看源码"
            >
              <Code2 className="h-3.5 w-3.5" />
            </button>
            {allowPin && complete && (
              <button
                type="button"
                onClick={() => void handlePin()}
                className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-200/70 hover:text-blue-600"
                title="钉选到项目知识板"
              >
                <Pin className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setFullscreen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900"
              title={fullscreen ? '退出全屏 (Esc)' : '全屏放大查看'}
            >
              {fullscreen ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span>退出全屏</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span>全屏</span>
                </>
              )}
            </button>
          </div>
        </div>

        {errorMessage && (
          <div className="shrink-0 border-b border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800">
            渲染异常：{errorMessage}
          </div>
        )}

        <div className={fullscreen ? 'flex min-h-0 flex-1 flex-col overflow-auto p-4' : 'p-3'}>
          {showSource ? (
            <pre
              className={`${
                fullscreen ? 'flex-1' : 'max-h-96'
              } overflow-auto rounded-lg bg-slate-900 p-3 font-mono text-xs text-slate-100`}
            >
              <code>{rawPayload}</code>
            </pre>
          ) : (
            children
          )}
        </div>
      </div>
    </WidgetFullscreenContext.Provider>
  );

  if (!fullscreen) {
    return cardBody;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-xs">
      <div className="h-full w-full">{cardBody}</div>
    </div>
  );
};
