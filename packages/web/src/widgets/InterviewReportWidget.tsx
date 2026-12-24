/**
 * 原生交互组件：模拟面试复盘报告（`widget:interview-report`）。
 * 集成 ECharts 五维能力雷达图、综合评分与整体评语、高频薄弱点一键切回学习模式补课，
 * 以及支持源码跳转的逐题复盘手风琴，且可直接钉选至项目知识板。
 */

import type { InterviewReportData } from '@codelearn/shared';
import * as echarts from 'echarts';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';

interface Props {
  data: InterviewReportData;
}

/** 根据分数返回统一的语义色阶样式 */
function scoreTone(score: number): { badge: string; bar: string; label: string } {
  if (score >= 85) {
    return {
      badge: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
      bar: 'bg-emerald-500',
      label: '掌握扎实',
    };
  }
  if (score >= 70) {
    return {
      badge: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200',
      bar: 'bg-blue-500',
      label: '基础良好',
    };
  }
  return {
    badge: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
    bar: 'bg-amber-500',
    label: '重点补强',
  };
}

export const InterviewReportWidget: React.FC<Props> = ({ data }) => {
  const openFile = useWorkbenchStore((s) => s.openFile);
  const remediateWeakPoint = useWorkbenchStore((s) => s.remediateWeakPoint);
  const streamingActive = useWorkbenchStore((s) => s.streaming.active);

  const radarRef = useRef<HTMLDivElement | null>(null);
  // 默认展开得分最低的一道题，优先聚焦最有复盘价值的失分点
  const [openIndex, setOpenIndex] = useState<number>(() => {
    let minIdx = 0;
    for (let i = 1; i < data.questions.length; i += 1) {
      if (data.questions[i].score < data.questions[minIdx].score) {
        minIdx = i;
      }
    }
    return minIdx;
  });

  useEffect(() => {
    const el = radarRef.current;
    if (!el) return;

    const chart = echarts.init(el);
    chart.setOption({
      tooltip: { trigger: 'item' },
      radar: {
        radius: '64%',
        splitNumber: 4,
        axisName: {
          color: '#334155',
          fontSize: 11,
          fontWeight: 500,
        },
        splitArea: {
          areaStyle: { color: ['#ffffff', '#f8fafc'] },
        },
        splitLine: { lineStyle: { color: '#e2e8f0' } },
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        indicator: data.dimensions.map((d) => ({ name: d.name, max: 100 })),
      },
      series: [
        {
          type: 'radar',
          data: [
            {
              value: data.dimensions.map((d) => Math.round(d.score)),
              name: '本场维度得分',
              areaStyle: { color: 'rgba(79, 70, 229, 0.2)' },
              lineStyle: { color: '#4f46e5', width: 2 },
              itemStyle: { color: '#4f46e5' },
            },
          ],
        },
      ],
    });

    const observer = new ResizeObserver(() => {
      chart.resize();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [data.dimensions]);

  const overallTone = scoreTone(data.overallScore);

  return (
    <div className="space-y-4">
      {/* 顶部总评与能力雷达区 */}
      <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 md:grid-cols-12">
        <div className="flex flex-col justify-between gap-3 md:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Award className="h-5 w-5 text-indigo-600" />
              <span className="text-xs font-semibold text-slate-600">综合表现</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {data.focusLabel && (
                <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700">
                  {data.focusLabel}
                </span>
              )}
              {data.difficultyLabel && (
                <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                  {data.difficultyLabel}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-baseline gap-2.5">
            <span className="text-4xl font-bold tracking-tight text-slate-900">
              {Math.round(data.overallScore)}
            </span>
            <span className="text-sm text-slate-400">/ 100</span>
            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${overallTone.badge}`}>
              {overallTone.label}
            </span>
          </div>

          <p className="text-xs leading-relaxed text-slate-700">{data.summary}</p>

          {/* 维度分条 */}
          <div className="space-y-1.5 pt-1">
            {data.dimensions.map((dim) => {
              const pct = Math.max(0, Math.min(100, Math.round(dim.score)));
              const tone = scoreTone(pct);
              return (
                <div key={dim.name} className="space-y-0.5" title={dim.comment}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-slate-700">{dim.name}</span>
                    <span className="font-mono text-slate-500">{pct}</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-center rounded-xl border border-slate-200/80 bg-white p-2 md:col-span-7">
          <div ref={radarRef} className="h-[250px] w-full" />
        </div>
      </div>

      {/* 高频薄弱点 + 一键回学习模式补课 */}
      {data.weakPoints.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
            <span>优先补课清单（点击一键切回学习模式讲透）</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {data.weakPoints.map((wp, idx) => (
              <div
                key={`${wp.topic}_${idx}`}
                className="flex flex-col justify-between gap-2 rounded-xl border border-amber-200/80 bg-amber-50/40 p-3"
              >
                <div>
                  <div className="text-xs font-semibold text-slate-900">{wp.topic}</div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-600">{wp.reason}</p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {wp.filePath ? (
                    <button
                      type="button"
                      onClick={() => void openFile(wp.filePath!, wp.line)}
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-600 hover:text-blue-700"
                    >
                      <FileCode2 className="h-3 w-3" />
                      <span className="max-w-[160px] truncate">
                        {wp.filePath}
                        {wp.line ? `:${wp.line}` : ''}
                      </span>
                    </button>
                  ) : (
                    <span />
                  )}
                  <button
                    type="button"
                    disabled={streamingActive}
                    onClick={() => void remediateWeakPoint(wp.topic, wp.studyPrompt)}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700 disabled:opacity-40"
                  >
                    去学习模式补课
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 逐题复盘手风琴 */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-slate-800">
          逐题复盘（共 {data.questions.length} 题）
        </div>
        <div className="space-y-2">
          {data.questions.map((q, idx) => {
            const expanded = openIndex === idx;
            const tone = scoreTone(q.score);
            const qNum = q.index ?? idx + 1;
            return (
              <div
                key={`q_${qNum}_${idx}`}
                className="overflow-hidden rounded-xl border border-slate-200 bg-white"
              >
                <button
                  type="button"
                  onClick={() => setOpenIndex(expanded ? -1 : idx)}
                  className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-slate-50"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {expanded ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                    )}
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                      Q{qNum}
                    </span>
                    <span className="truncate text-xs font-medium text-slate-900">{q.question}</span>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${tone.badge}`}>
                    {Math.round(q.score)} 分
                  </span>
                </button>

                {expanded && (
                  <div className="space-y-3 border-t border-slate-100 bg-slate-50/50 px-4 py-3 text-xs">
                    {q.highlights.length > 0 && (
                      <div>
                        <div className="mb-1 flex items-center gap-1 font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>回答亮点</span>
                        </div>
                        <ul className="list-disc space-y-0.5 pl-4 text-slate-700">
                          {q.highlights.map((h, i) => (
                            <li key={i}>{h}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {q.gaps.length > 0 && (
                      <div>
                        <div className="mb-1 flex items-center gap-1 font-semibold text-amber-700">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>暴露盲区 / 失分点</span>
                        </div>
                        <ul className="list-disc space-y-0.5 pl-4 text-slate-700">
                          {q.gaps.map((g, i) => (
                            <li key={i}>{g}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div>
                      <div className="mb-1 font-semibold text-slate-800">参考思路与高分拆解</div>
                      <p className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-2.5 leading-relaxed text-slate-700">
                        {q.referenceAnswer}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      {q.filePath ? (
                        <button
                          type="button"
                          onClick={() => void openFile(q.filePath!, q.line)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] text-blue-700 hover:bg-blue-50"
                        >
                          <FileCode2 className="h-3.5 w-3.5" />
                          对照源码 {q.filePath}
                          {q.line ? `:${q.line}` : ''}
                        </button>
                      ) : (
                        <span />
                      )}
                      <button
                        type="button"
                        disabled={streamingActive}
                        onClick={() =>
                          void remediateWeakPoint(
                            `面试第 ${qNum} 题`,
                            `面试题是「${q.question}」，我的失分点是：${q.gaps.join('；') || '理解还不够深入'}。`,
                          )
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 hover:underline disabled:opacity-40"
                      >
                        切到学习模式把这题讲透
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
