/**
 * 全局设置与本机环境检测弹窗。
 * 负责维护默认 GitHub 克隆根目录、默认 AI 引擎、默认只读开关、GitHub 凭据（gh / PAT）以及检测本机 CLI 状态。
 */

import type { AgentEngine, GithubAuthMode, LearningStyle } from '@codelearn/shared';
import { CheckCircle2, RefreshCw, X, XCircle } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';

interface Props {
  open: boolean;
  onClose: () => void;
}

export const SettingsModal: React.FC<Props> = ({ open, onClose }) => {
  const settings = useWorkbenchStore((s) => s.settings);
  const env = useWorkbenchStore((s) => s.env);
  const updateSettings = useWorkbenchStore((s) => s.updateSettings);
  const refreshEnv = useWorkbenchStore((s) => s.refreshEnv);

  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [defaultEngine, setDefaultEngine] = useState<AgentEngine>('claude');
  const [defaultReadOnly, setDefaultReadOnly] = useState(true);
  const [defaultLearningStyle, setDefaultLearningStyle] = useState<LearningStyle>('plain');
  const [githubAuthMode, setGithubAuthMode] = useState<GithubAuthMode>('auto');
  const [patInput, setPatInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!open || !settings) return;
    setWorkspaceRoot(settings.workspaceRoot);
    setDefaultEngine(settings.defaultEngine);
    setDefaultReadOnly(settings.defaultReadOnly);
    setDefaultLearningStyle(settings.defaultLearningStyle);
    setGithubAuthMode(settings.githubAuthMode);
    setPatInput('');
  }, [open, settings]);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    try {
      await updateSettings({
        workspaceRoot: workspaceRoot.trim(),
        defaultEngine,
        defaultReadOnly,
        defaultLearningStyle,
        githubAuthMode,
        ...(patInput.trim() ? { githubPat: patInput.trim() } : {}),
      });
      setPatInput('');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleClearPat = async () => {
    setSaving(true);
    try {
      await updateSettings({ githubPat: null });
    } finally {
      setSaving(false);
    }
  };

  const handleRefreshEnv = async () => {
    setChecking(true);
    try {
      await refreshEnv();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">工作台设置与本机 CLI 状态</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          {/* 本机环境检测 */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="font-semibold text-slate-800">本机命令行工具检测（纯 CLI 直连）</span>
              <button
                type="button"
                disabled={checking}
                onClick={() => void handleRefreshEnv()}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
              >
                <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
                重新检测
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {env &&
                (['claude', 'codex', 'git', 'gh'] as const).map((name) => {
                  const info = env.tools[name];
                  return (
                    <div
                      key={name}
                      className="rounded-lg border border-slate-200 bg-white p-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-slate-800">{name}</span>
                        {info.available ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        ) : (
                          <XCircle className="h-4 w-4 text-slate-300" />
                        )}
                      </div>
                      <div className="mt-1 truncate text-[11px] text-slate-500">
                        {info.available ? info.version : info.hint}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>

          {/* 仓库与默认会话配置 */}
          <div className="space-y-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">
                GitHub 默认拉取工作根目录
              </label>
              <input
                type="text"
                value={workspaceRoot}
                onChange={(e) => setWorkspaceRoot(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-medium text-slate-700">默认对话引擎</label>
                <select
                  value={defaultEngine}
                  onChange={(e) => setDefaultEngine(e.target.value as AgentEngine)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs focus:border-blue-500 focus:outline-none"
                >
                  <option value="claude">Claude Code CLI</option>
                  <option value="codex">OpenAI Codex CLI</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">默认讲解风格</label>
                <select
                  value={defaultLearningStyle}
                  onChange={(e) => setDefaultLearningStyle(e.target.value as LearningStyle)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs focus:border-blue-500 focus:outline-none"
                >
                  <option value="plain">通俗易懂（大白话 + 类比）</option>
                  <option value="architecture">架构与选型（设计权衡）</option>
                  <option value="code">源码深挖（文件与行号）</option>
                </select>
              </div>
            </div>

            <div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={defaultReadOnly}
                  onChange={(e) => setDefaultReadOnly(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <span>新会话默认开启只读保护</span>
              </label>
            </div>
          </div>

          {/* GitHub 鉴权 */}
          <div className="space-y-2.5 border-t border-slate-200 pt-4">
            <div className="font-semibold text-slate-800">GitHub 账号鉴权（用于私有仓库）</div>
            <select
              value={githubAuthMode}
              onChange={(e) => setGithubAuthMode(e.target.value as GithubAuthMode)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs focus:border-blue-500 focus:outline-none"
            >
              <option value="auto">自动（优先本机 gh 登录态，其次 PAT）</option>
              <option value="gh">仅使用本机 gh CLI 登录态</option>
              <option value="pat">仅使用 Personal Access Token (PAT)</option>
              <option value="none">不使用凭据（仅拉取公开仓库）</option>
            </select>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="font-medium text-slate-700">
                  Fine-grained PAT（建议仅授 Contents: Read-only）
                </span>
                {settings?.hasGithubPat && (
                  <button
                    type="button"
                    onClick={() => void handleClearPat()}
                    className="text-rose-600 hover:underline"
                  >
                    清除已保存 Token ({settings.githubPatPreview})
                  </button>
                )}
              </div>
              <input
                type="password"
                value={patInput}
                onChange={(e) => setPatInput(e.target.value)}
                placeholder={
                  settings?.hasGithubPat
                    ? '已保存 Token（留空保持不变，输入新值将覆盖）'
                    : '输入 github_pat_... 或 ghp_...'
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
};
