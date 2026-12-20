/**
 * 工作台顶部控制栏。
 * 提供项目切换与移除、Git 分支/Tag 切换与拉取同步、导入项目入口、当前引擎与只读状态展示及设置入口。
 */

import type { GitRefsDTO } from '@codelearn/shared';
import {
  BookOpen,
  FolderPlus,
  GitBranch,
  GraduationCap,
  Lock,
  RefreshCw,
  Settings,
  Trash2,
  Unlock,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';

interface TopBarProps {
  onOpenImport: () => void;
  onOpenSettings: () => void;
  onOpenInterview: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  onOpenImport,
  onOpenSettings,
  onOpenInterview,
}) => {
  const projects = useWorkbenchStore((s) => s.projects);
  const activeProjectId = useWorkbenchStore((s) => s.activeProjectId);
  const sessions = useWorkbenchStore((s) => s.sessions);
  const activeSessionId = useWorkbenchStore((s) => s.activeSessionId);
  const selectProject = useWorkbenchStore((s) => s.selectProject);
  const removeProject = useWorkbenchStore((s) => s.removeProject);
  const replaceProjectMeta = useWorkbenchStore((s) => s.replaceProjectMeta);
  const showToast = useWorkbenchStore((s) => s.showToast);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  const [refs, setRefs] = useState<GitRefsDTO | null>(null);
  const [gitBusy, setGitBusy] = useState(false);

  useEffect(() => {
    if (!activeProject || !activeProject.isGitRepo) {
      setRefs(null);
      return;
    }
    let cancelled = false;
    api
      .listGitRefs(activeProject.id)
      .then((r) => {
        if (!cancelled) setRefs(r);
      })
      .catch(() => {
        if (!cancelled) setRefs(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProject?.id, activeProject?.currentRef, activeProject?.isGitRepo]);

  const handleCheckout = async (ref: string) => {
    if (!activeProject || !ref) return;
    setGitBusy(true);
    try {
      const updated = await api.checkoutGitRef(activeProject.id, ref);
      replaceProjectMeta(updated);
      showToast(`已切换引用至 ${updated.currentRef ?? ref}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '切换分支失败');
    } finally {
      setGitBusy(false);
    }
  };

  const handlePull = async () => {
    if (!activeProject) return;
    setGitBusy(true);
    try {
      const updated = await api.pullGitRepo(activeProject.id);
      replaceProjectMeta(updated);
      showToast('已同步最新远端提交');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '拉取更新失败');
    } finally {
      setGitBusy(false);
    }
  };

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex items-center gap-1.5 font-semibold text-slate-900">
          <BookOpen className="h-4 w-4 text-blue-600" />
          <span className="text-sm tracking-tight">CodeLearn</span>
        </div>

        <span className="text-slate-300">/</span>

        {/* 项目选择器 */}
        <select
          value={activeProjectId ?? ''}
          onChange={(e) => {
            if (e.target.value) void selectProject(e.target.value);
          }}
          className="max-w-[240px] truncate rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
          aria-label="选择学习项目"
        >
          {projects.length === 0 && <option value="">暂无已导入项目</option>}
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        {/* Git 分支/Tag 切换与同步 */}
        {activeProject?.isGitRepo && (
          <div className="hidden items-center gap-1 md:flex">
            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600">
              <GitBranch className="h-3.5 w-3.5 text-slate-400" />
              <select
                disabled={gitBusy}
                value=""
                onChange={(e) => {
                  if (e.target.value) void handleCheckout(e.target.value);
                }}
                className="max-w-[160px] bg-transparent text-xs font-mono text-slate-700 focus:outline-none"
                title="切换分支或 Tag"
              >
                <option value="">{activeProject.currentRef ?? 'HEAD'}</option>
                {refs && refs.branches.length > 0 && (
                  <optgroup label="分支">
                    {refs.branches.map((b) => (
                      <option key={`b_${b}`} value={b}>
                        {b}
                      </option>
                    ))}
                  </optgroup>
                )}
                {refs && refs.tags.length > 0 && (
                  <optgroup label="Tag">
                    {refs.tags.map((t) => (
                      <option key={`t_${t}`} value={t}>
                        {t}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>

            <button
              type="button"
              disabled={gitBusy}
              onClick={() => void handlePull()}
              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-800 disabled:opacity-40"
              title="git pull 更新最新代码"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${gitBusy ? 'animate-spin' : ''}`} />
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-medium text-white shadow-xs hover:bg-blue-700"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          导入项目
        </button>

        {activeProject && (
          <button
            type="button"
            onClick={onOpenInterview}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white shadow-xs hover:bg-indigo-700"
            title="围绕当前项目真实代码开启一场模拟技术面试"
          >
            <GraduationCap className="h-3.5 w-3.5" />
            模拟面试
          </button>
        )}

        {activeProject && (
          <button
            type="button"
            onClick={() => {
              if (window.confirm(`确定从工作台移除「${activeProject.name}」的记录？（不会删除磁盘源码）`)) {
                void removeProject(activeProject.id);
              }
            }}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
            title="从工作台移除此项目记录"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {activeSession && (
          <>
            <span className="hidden rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 sm:inline-flex">
              {activeSession.engine === 'claude' ? 'Claude Code CLI' : 'OpenAI Codex CLI'}
            </span>
            <span
              className={`hidden items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium sm:inline-flex ${
                activeSession.readOnly
                  ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                  : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
              }`}
              title={
                activeSession.readOnly
                  ? '只读学习模式：禁止 CLI 写入源码文件'
                  : '读写模式：允许 CLI 编辑文件'
              }
            >
              {activeSession.readOnly ? (
                <Lock className="h-3 w-3" />
              ) : (
                <Unlock className="h-3 w-3" />
              )}
              {activeSession.readOnly ? '只读保护' : '可写模式'}
            </span>
          </>
        )}

        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Settings className="h-3.5 w-3.5" />
          设置
        </button>
      </div>
    </header>
  );
};
