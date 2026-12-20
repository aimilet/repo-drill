/**
 * 导入学习项目弹窗。
 * 支持「本地文件夹选择/直填路径」和「GitHub 仓库 URL 浅克隆（含 SSE 实时拉取日志）」两种模式。
 */

import { ArrowUp, Folder, Github, Loader2, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';

interface Props {
  open: boolean;
  onClose: () => void;
}

export const ImportProjectModal: React.FC<Props> = ({ open, onClose }) => {
  const settings = useWorkbenchStore((s) => s.settings);
  const onProjectAdded = useWorkbenchStore((s) => s.onProjectAdded);

  const [tab, setTab] = useState<'local' | 'github'>('local');

  // 本地目录模式状态
  const [localPath, setLocalPath] = useState('');
  const [customName, setCustomName] = useState('');
  const [browsePath, setBrowsePath] = useState('');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [quickRoots, setQuickRoots] = useState<Array<{ label: string; path: string }>>([]);
  const [dirs, setDirs] = useState<Array<{ name: string; path: string }>>([]);
  const [browseLoading, setBrowseLoading] = useState(false);

  /** 在前端实时预览 Windows 路径对应的 WSL 挂载路径，方便用户确认 */
  const previewWindowsMapping = (raw: string): string | null => {
    const cleaned = raw.trim().replace(/^["']|["']$/g, '').trim();
    const driveMatch = /^([A-Za-z]):(?:[\\/](.*))?$/.exec(cleaned);
    if (driveMatch) {
      const drive = driveMatch[1].toLowerCase();
      const rest = (driveMatch[2] ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      return rest ? `/mnt/${drive}/${rest}` : `/mnt/${drive}`;
    }
    const uncMatch = /^\\\\(?:wsl\.localhost|wsl\$)\\[^\\]+(?:\\(.*))?$/i.exec(cleaned);
    if (uncMatch) {
      const rest = (uncMatch[1] ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
      return rest ? `/${rest}` : '/';
    }
    return null;
  };
  const mappedPreview = previewWindowsMapping(localPath);

  // GitHub 克隆模式状态
  const [repoInput, setRepoInput] = useState('');
  const [branch, setBranch] = useState('');
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [cloneLogs, setCloneLogs] = useState<string[]>([]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDirectory = async (dir?: string) => {
    setBrowseLoading(true);
    setError(null);
    try {
      const res = await api.browseDirs(dir);
      setBrowsePath(res.currentPath);
      setParentPath(res.parentPath);
      setQuickRoots(res.quickRoots ?? []);
      setDirs(res.directories);
      setLocalPath(res.currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBrowseLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCloneLogs([]);
    setWorkspaceRoot(settings?.workspaceRoot ?? '');
    void loadDirectory();
  }, [open, settings?.workspaceRoot]);

  if (!open) return null;

  const handleImportLocal = async () => {
    if (!localPath.trim()) {
      setError('请选择或输入本地项目目录路径');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const project = await api.importLocalProject(
        localPath.trim(),
        customName.trim() || undefined,
      );
      await onProjectAdded(project);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCloneGithub = async () => {
    if (!repoInput.trim()) {
      setError('请输入 GitHub 仓库地址（如 owner/repo 或 https://github.com/owner/repo）');
      return;
    }
    setBusy(true);
    setError(null);
    setCloneLogs([]);
    try {
      let clonedProject = null as Awaited<ReturnType<typeof api.importLocalProject>> | null;
      await api.cloneGithubProject(
        {
          repoInput: repoInput.trim(),
          branch: branch.trim() || undefined,
          workspaceRoot: workspaceRoot.trim() || undefined,
        },
        (evt) => {
          if (evt.type === 'progress') {
            setCloneLogs((prev) => [...prev.slice(-30), evt.message]);
          } else if (evt.type === 'done') {
            clonedProject = evt.project;
          } else if (evt.type === 'error') {
            setError(evt.message);
          }
        },
      );
      if (clonedProject) {
        await onProjectAdded(clonedProject);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">导入学习项目</h2>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 来源切换 Tab */}
        <div className="flex gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setTab('local');
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === 'local'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'
            }`}
          >
            <Folder className="h-3.5 w-3.5" />
            本地文件夹
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setTab('github');
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === 'github'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'
            }`}
          >
            <Github className="h-3.5 w-3.5" />
            GitHub 仓库
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {tab === 'local' ? (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  项目目录路径（直接支持 Windows 路径如 D:\projects\demo 或 WSL 路径）
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={localPath}
                    onChange={(e) => setLocalPath(e.target.value)}
                    placeholder="D:\projects\demo 或 /mnt/d/projects/demo"
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void loadDirectory(localPath)}
                    className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    title="跳转到该目录预览"
                  >
                    定位
                  </button>
                </div>
                {mappedPreview && (
                  <p className="mt-1 font-mono text-[11px] text-emerald-700">
                    已自动识别 Windows 路径，将映射为：{mappedPreview}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  显示名称（可选，默认取目录名）
                </label>
                <input
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="例如：my-react-study"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>

              {/* 目录浏览器 */}
              <div className="overflow-hidden rounded-lg border border-slate-200">
                {quickRoots.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50/70 px-3 py-1.5">
                    <span className="mr-1 text-[11px] text-slate-500">快速跳转：</span>
                    {quickRoots.map((root) => (
                      <button
                        key={root.path}
                        type="button"
                        onClick={() => void loadDirectory(root.path)}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                          browsePath === root.path
                            ? 'bg-blue-600 text-white'
                            : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-blue-50'
                        }`}
                      >
                        {root.label}
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex items-center justify-between bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
                  <span className="truncate font-mono">{browsePath}</span>
                  {parentPath && (
                    <button
                      type="button"
                      onClick={() => void loadDirectory(parentPath)}
                      className="inline-flex shrink-0 items-center gap-1 rounded bg-white px-2 py-0.5 text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100"
                    >
                      <ArrowUp className="h-3 w-3" />
                      上级目录
                    </button>
                  )}
                </div>
                <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto">
                  {browseLoading ? (
                    <div className="p-4 text-center text-xs text-slate-400">正在读取目录...</div>
                  ) : dirs.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400">当前目录无子文件夹</div>
                  ) : (
                    dirs.map((d) => (
                      <button
                        key={d.path}
                        type="button"
                        onClick={() => void loadDirectory(d.path)}
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-blue-50"
                      >
                        <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                        <span className="truncate">{d.name}</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  GitHub 仓库地址或简写
                </label>
                <input
                  type="text"
                  value={repoInput}
                  onChange={(e) => setRepoInput(e.target.value)}
                  placeholder="例如：facebook/react 或 https://github.com/vercel/next.js"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    指定分支 / Tag（可选）
                  </label>
                  <input
                    type="text"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="默认仓库主分支"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    本地拉取根目录
                  </label>
                  <input
                    type="text"
                    value={workspaceRoot}
                    onChange={(e) => setWorkspaceRoot(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                公开仓库免登录直接浅克隆（<code>--depth 1</code>）；私有仓库将自动按「设置」中的 gh 登录态或 PAT 进行鉴权。
              </p>

              {cloneLogs.length > 0 && (
                <pre className="max-h-40 overflow-auto rounded-lg bg-slate-900 p-3 font-mono text-[11px] text-emerald-300">
                  {cloneLogs.join('\n')}
                </pre>
              )}
            </>
          )}

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void (tab === 'local' ? handleImportLocal() : handleCloneGithub())}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {tab === 'local' ? '导入选中目录' : '开始克隆并导入'}
          </button>
        </div>
      </div>
    </div>
  );
};
