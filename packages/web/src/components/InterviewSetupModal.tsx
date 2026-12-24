/**
 * 模拟面试开场配置弹窗。
 * 提供考察视角（默认「综合简历深挖」盲听口述+后台源码验真）、面试难度、题量规模、
 * AI 面试官引擎、可选目录范围与可选参考面经/岗位偏好配置，确认后自动创建 interview 会话并触发开场首题。
 */

import type {
  AgentEngine,
  FileTreeNode,
  InterviewConfig,
  InterviewDifficulty,
  InterviewFocus,
} from '@codelearn/shared';
import { Briefcase, Code2, Flame, GraduationCap, Layers, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';

interface Props {
  open: boolean;
  onClose: () => void;
}

const REFERENCE_MAX_LENGTH = 2000;

const FOCUS_OPTIONS: Array<{
  value: InterviewFocus;
  title: string;
  badge?: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    value: 'comprehensive',
    title: '综合简历深挖',
    badge: '推荐',
    desc: '模拟真实盲听面试：先听你口述，顺着回答追问权衡与相关八股，源码仅后台验真',
    icon: <Briefcase className="h-4 w-4 text-violet-600" />,
  },
  {
    value: 'architecture',
    title: '架构与技术选型',
    desc: '扮演技术主管：重点拷问分层边界、方案取舍、容量瓶颈与生产演进策略',
    icon: <Layers className="h-4 w-4 text-indigo-600" />,
  },
  {
    value: 'code',
    title: '核心源码与实现',
    desc: '闭卷 Code Review：锚定真实文件深挖执行链路、并发时序、异常与安全校验',
    icon: <Code2 className="h-4 w-4 text-blue-600" />,
  },
];

const DIFFICULTY_OPTIONS: Array<{ value: InterviewDifficulty; label: string; hint: string }> = [
  { value: 'gentle', label: '温和引导', hint: '刚学完热身，答不全时循序提示' },
  { value: 'standard', label: '标准面试', hint: '贴近真实技术面，每题追问 1~2 轮' },
  { value: 'hard', label: '高压深挖', hint: '直指盲区与极端故障假设，追问犀利' },
];

const COUNT_OPTIONS: Array<{ value: 3 | 5 | 8; label: string }> = [
  { value: 3, label: '快速 3 题' },
  { value: 5, label: '标准 5 题' },
  { value: 8, label: '深度 8 题' },
];

export const InterviewSetupModal: React.FC<Props> = ({ open, onClose }) => {
  const activeProjectId = useWorkbenchStore((s) => s.activeProjectId);
  const projects = useWorkbenchStore((s) => s.projects);
  const settings = useWorkbenchStore((s) => s.settings);
  const sessions = useWorkbenchStore((s) => s.sessions);
  const activeSessionId = useWorkbenchStore((s) => s.activeSessionId);
  const startInterview = useWorkbenchStore((s) => s.startInterview);
  const showToast = useWorkbenchStore((s) => s.showToast);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  const [engine, setEngine] = useState<AgentEngine>('claude');
  const [focus, setFocus] = useState<InterviewFocus>('comprehensive');
  const [difficulty, setDifficulty] = useState<InterviewDifficulty>('standard');
  const [questionCount, setQuestionCount] = useState<3 | 5 | 8>(5);
  const [targetScope, setTargetScope] = useState('');
  const [referenceContext, setReferenceContext] = useState('');
  const [topDirs, setTopDirs] = useState<FileTreeNode[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEngine(activeSession?.engine ?? settings?.defaultEngine ?? 'claude');
    setTargetScope('');
    setReferenceContext('');
    if (!activeProjectId) {
      setTopDirs([]);
      return;
    }
    let cancelled = false;
    api
      .getFileTree(activeProjectId, '')
      .then((nodes) => {
        if (!cancelled) {
          setTopDirs(nodes.filter((n) => n.type === 'directory').slice(0, 10));
        }
      })
      .catch(() => {
        if (!cancelled) setTopDirs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeProjectId, activeSession?.engine, settings?.defaultEngine]);

  if (!open) return null;

  const handleStart = async () => {
    if (!activeProject) {
      showToast('请先选择一个学习项目');
      return;
    }
    const cleanScope = targetScope.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (cleanScope && (cleanScope.includes('..') || /^[A-Za-z]:/.test(cleanScope))) {
      showToast('考察范围请填写项目内的相对目录路径');
      return;
    }

    const cleanRef = referenceContext.trim();
    if (cleanRef.length > REFERENCE_MAX_LENGTH) {
      showToast(`参考面经或岗位偏好最多 ${REFERENCE_MAX_LENGTH} 字`);
      return;
    }

    const config: InterviewConfig = {
      focus,
      difficulty,
      questionCount,
      targetScope: cleanScope || undefined,
      referenceContext: cleanRef || undefined,
    };

    setSubmitting(true);
    try {
      onClose();
      await startInterview({ engine, config });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '启动模拟面试失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* 顶部标题 */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-gradient-to-r from-indigo-50/80 to-white px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <GraduationCap className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">开启项目实战模拟面试</h2>
              <p className="text-[11px] text-slate-500">
                围绕「{activeProject?.name ?? '当前项目'}」口述追问与真实源码后台验真，结束后输出五维复盘报告
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[75vh] space-y-4 overflow-y-auto px-5 py-4">
          {/* 1. 考察视角 */}
          <div>
            <label className="mb-2 block text-xs font-semibold text-slate-700">考察视角</label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {FOCUS_OPTIONS.map((opt) => {
                const selected = focus === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setFocus(opt.value)}
                    className={`rounded-xl border p-3 text-left transition ${
                      selected
                        ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-xs font-semibold text-slate-900">
                      <span className="flex items-center gap-1.5">
                        {opt.icon}
                        <span>{opt.title}</span>
                      </span>
                      {opt.badge && (
                        <span className="rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-medium text-violet-700">
                          {opt.badge}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. 难度与题量 */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">面试难度</label>
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
                {DIFFICULTY_OPTIONS.map((opt) => {
                  const selected = difficulty === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDifficulty(opt.value)}
                      className={`rounded-lg py-1.5 text-xs font-medium transition ${
                        selected
                          ? 'bg-white text-indigo-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">
                {DIFFICULTY_OPTIONS.find((o) => o.value === difficulty)?.hint}
              </p>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">题量规模</label>
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
                {COUNT_OPTIONS.map((opt) => {
                  const selected = questionCount === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setQuestionCount(opt.value)}
                      className={`rounded-lg py-1.5 text-xs font-medium transition ${
                        selected
                          ? 'bg-white text-indigo-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">
                中途也可随时点击「结束并出报告」提前收尾评分
              </p>
            </div>
          </div>

          {/* 3. 面试官引擎 */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">面试官引擎</label>
            <div className="inline-flex rounded-xl bg-slate-100 p-1">
              {(['claude', 'codex'] as const).map((eng) => (
                <button
                  key={eng}
                  type="button"
                  onClick={() => setEngine(eng)}
                  className={`rounded-lg px-3.5 py-1 text-xs font-medium transition ${
                    engine === eng
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {eng === 'claude' ? 'Claude Code CLI' : 'OpenAI Codex CLI'}
                </button>
              ))}
            </div>
          </div>

          {/* 4. 可选聚焦范围 */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              聚焦模块范围 <span className="font-normal text-slate-400">（可选，留空考察全项目）</span>
            </label>
            <input
              type="text"
              value={targetScope}
              onChange={(e) => setTargetScope(e.target.value)}
              placeholder="例如：packages/server/src/agents 或 src/core"
              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs text-slate-800 placeholder:font-sans placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />
            {topDirs.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setTargetScope('')}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] transition ${
                    targetScope === ''
                      ? 'bg-indigo-100 font-medium text-indigo-700'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  全项目
                </button>
                {topDirs.map((dir) => (
                  <button
                    key={dir.path}
                    type="button"
                    onClick={() => setTargetScope(dir.path)}
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] transition ${
                      targetScope === dir.path
                        ? 'bg-indigo-100 font-medium text-indigo-700'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {dir.name}/
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 5. 可选参考面经 / 目标岗位偏好 */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">
                参考面经 / 目标岗位偏好{' '}
                <span className="font-normal text-slate-400">（可选，留空自动按领域高频面经发问）</span>
              </label>
              <span
                className={`font-mono text-[11px] ${
                  referenceContext.length > REFERENCE_MAX_LENGTH ? 'text-rose-600' : 'text-slate-400'
                }`}
              >
                {referenceContext.length}/{REFERENCE_MAX_LENGTH}
              </span>
            </div>
            <textarea
              rows={3}
              maxLength={REFERENCE_MAX_LENGTH}
              value={referenceContext}
              onChange={(e) => setReferenceContext(e.target.value)}
              placeholder="粘贴目标岗位 JD、公司面试风格、高频面经考点或参考笔记（例如：大厂 AI Agent 岗，重点追问工具路由、上下文压缩、容错兜底与线上评测指标）"
              className="w-full resize-none rounded-lg border border-slate-200 px-3 py-2 text-xs leading-relaxed text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        {/* 底部动作条 */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
            <Flame className="h-3.5 w-3.5 text-amber-500" />
            <span>默认开启闭卷与只读保护，源码用于后台核查口述与赛后复盘</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={submitting || !activeProject}
              onClick={() => void handleStart()}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white shadow-xs hover:bg-indigo-700 disabled:opacity-40"
            >
              开始模拟面试
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
