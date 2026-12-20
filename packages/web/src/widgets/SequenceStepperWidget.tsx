/**
 * 原生交互组件：单步执行链路步进器。
 * 支持上一步/下一步/自动播放、调用参与者高亮、状态变量快照查看与一键定位源码行。
 */

import type { SequenceStepperData } from '@codelearn/shared';
import { ChevronLeft, ChevronRight, FileCode2, Pause, Play } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';

interface Props {
  data: SequenceStepperData;
}

export const SequenceStepperWidget: React.FC<Props> = ({ data }) => {
  const openFile = useWorkbenchStore((s) => s.openFile);
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);

  const safeIdx = Math.min(stepIdx, data.steps.length - 1);
  const current = data.steps[safeIdx];

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setStepIdx((prev) => {
        if (prev >= data.steps.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 1800);
    return () => window.clearInterval(timer);
  }, [playing, data.steps.length]);

  const jumpToStep = (idx: number) => {
    setStepIdx(idx);
    const target = data.steps[idx];
    if (target?.filePath) {
      void openFile(target.filePath, target.line);
    }
  };

  return (
    <div className="space-y-3">
      {data.description && <p className="text-xs text-slate-600">{data.description}</p>}

      {/* 顶部步骤时间线 */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {data.steps.map((step, idx) => {
          const active = idx === safeIdx;
          const passed = idx < safeIdx;
          return (
            <button
              key={`${step.actor}_${idx}`}
              type="button"
              onClick={() => jumpToStep(idx)}
              className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                active
                  ? 'border-blue-500 bg-blue-50 text-blue-800 shadow-xs'
                  : passed
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              <div className="text-[10px] font-medium opacity-75">
                Step {idx + 1} · {step.actor}
              </div>
              <div className="max-w-[140px] truncate font-medium">{step.title}</div>
            </button>
          );
        })}
      </div>

      {/* 当前步骤详情与变量状态快照 */}
      {current && (
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="rounded bg-blue-600 px-2 py-0.5 text-xs font-semibold text-white">
                {safeIdx + 1} / {data.steps.length}
              </span>
              <span className="rounded bg-slate-200 px-2 py-0.5 font-mono text-xs text-slate-700">
                {current.actor}
              </span>
              <span className="text-sm font-semibold text-slate-900">{current.title}</span>
            </div>
            {current.filePath && (
              <button
                type="button"
                onClick={() => void openFile(current.filePath!, current.line)}
                className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 font-mono text-xs text-blue-700 hover:bg-blue-100"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                {current.filePath}
                {current.line ? `:${current.line}` : ''}
              </button>
            )}
          </div>

          <p className="mt-2 text-sm leading-relaxed text-slate-700">{current.description}</p>

          {current.state && Object.keys(current.state).length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                关键变量 / 状态快照
              </div>
              <pre className="overflow-x-auto rounded-lg bg-slate-900 p-2.5 font-mono text-xs text-emerald-300">
                <code>{JSON.stringify(current.state, null, 2)}</code>
              </pre>
            </div>
          )}
        </div>
      )}

      {/* 步进控制栏 */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safeIdx === 0}
            onClick={() => jumpToStep(Math.max(0, safeIdx - 1))}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            上一步
          </button>
          <button
            type="button"
            disabled={safeIdx >= data.steps.length - 1}
            onClick={() => jumpToStep(Math.min(data.steps.length - 1, safeIdx + 1))}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            下一步
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            if (!playing && safeIdx >= data.steps.length - 1) {
              setStepIdx(0);
            }
            setPlaying((v) => !v);
          }}
          className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100"
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {playing ? '暂停播放' : '自动播放'}
        </button>
      </div>
    </div>
  );
};
