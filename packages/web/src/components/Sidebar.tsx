/**
 * 左侧边栏：支持在「文件树 + 会话列表」与「项目知识板（已钉选交互卡片）」之间切换。
 * 目录树采用单层按需懒加载，知识板支持卡片交互预览及一键导出 Markdown 学习笔记。
 */

import type { FileTreeNode, PinnedWidgetDTO } from '@codelearn/shared';
import {
  ChevronDown,
  ChevronRight,
  Download,
  EyeOff,
  FileCode2,
  Folder,
  FolderOpen,
  GraduationCap,
  MessageSquare,
  Pin,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';
import { WidgetRenderer } from '../widgets/WidgetRenderer';

/** 递归可展开文件树节点 */
const TreeItem: React.FC<{
  projectId: string;
  node: FileTreeNode;
  depth: number;
  activeFilePath: string | null;
  onSelectFile: (path: string) => void;
}> = ({ projectId, node, depth, activeFilePath, onSelectFile }) => {
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<FileTreeNode[] | null>(null);
  const [loading, setLoading] = useState(false);

  const toggleDir = async () => {
    if (node.type !== 'directory') {
      onSelectFile(node.path);
      return;
    }
    const next = !expanded;
    setExpanded(next);
    if (next && children === null) {
      setLoading(true);
      try {
        const list = await api.getFileTree(projectId, node.path);
        setChildren(list);
      } catch {
        setChildren([]);
      } finally {
        setLoading(false);
      }
    }
  };

  const isSelected = node.type === 'file' && activeFilePath === node.path;

  return (
    <div>
      <button
        type="button"
        onClick={() => void toggleDir()}
        style={{ paddingLeft: `${depth * 14 + 10}px` }}
        className={`flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs transition ${
          isSelected
            ? 'bg-blue-50 font-medium text-blue-700'
            : 'text-slate-700 hover:bg-slate-100'
        }`}
      >
        {node.type === 'directory' ? (
          <>
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
            {expanded ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            )}
          </>
        ) : (
          <>
            <span className="w-3.5 shrink-0" />
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          </>
        )}
        <span className="truncate">{node.name}</span>
      </button>

      {expanded && loading && (
        <div
          style={{ paddingLeft: `${(depth + 1) * 14 + 20}px` }}
          className="py-1 text-[11px] text-slate-400"
        >
          加载中...
        </div>
      )}

      {expanded &&
        children &&
        children.map((child) => (
          <TreeItem
            key={child.path}
            projectId={projectId}
            node={child}
            depth={depth + 1}
            activeFilePath={activeFilePath}
            onSelectFile={onSelectFile}
          />
        ))}
    </div>
  );
};

export const Sidebar: React.FC<{ onOpenInterview: () => void }> = ({ onOpenInterview }) => {
  const activeProjectId = useWorkbenchStore((s) => s.activeProjectId);
  const projects = useWorkbenchStore((s) => s.projects);
  const sessions = useWorkbenchStore((s) => s.sessions);
  const activeSessionId = useWorkbenchStore((s) => s.activeSessionId);
  const closedBookMode = useWorkbenchStore((s) => s.closedBookMode);
  const pins = useWorkbenchStore((s) => s.pins);
  const activeFilePath = useWorkbenchStore((s) => s.codePanel.file?.path ?? null);
  const openFile = useWorkbenchStore((s) => s.openFile);
  const selectSession = useWorkbenchStore((s) => s.selectSession);
  const createSession = useWorkbenchStore((s) => s.createSession);
  const deleteSession = useWorkbenchStore((s) => s.deleteSession);
  const deletePin = useWorkbenchStore((s) => s.deletePin);
  const settings = useWorkbenchStore((s) => s.settings);

  const [tab, setTab] = useState<'files' | 'pins'>('files');
  const [rootNodes, setRootNodes] = useState<FileTreeNode[]>([]);
  const [previewPin, setPreviewPin] = useState<PinnedWidgetDTO | null>(null);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const isClosedBookInterview = activeSession?.mode === 'interview' && closedBookMode;

  useEffect(() => {
    if (!activeProjectId) {
      setRootNodes([]);
      return;
    }
    let cancelled = false;
    api
      .getFileTree(activeProjectId, '')
      .then((list) => {
        if (!cancelled) setRootNodes(list);
      })
      .catch(() => {
        if (!cancelled) setRootNodes([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, activeProject?.currentRef]);

  /** 将当前项目已钉选卡片导出为一份 Markdown 学习笔记 */
  const handleExportPins = () => {
    if (!activeProject || pins.length === 0) return;
    const lines: string[] = [
      `# ${activeProject.name} — 源码学习知识板`,
      '',
      `导出时间：${new Date().toLocaleString()}`,
      '',
    ];
    for (const pin of pins) {
      const fence = pin.kind === 'mermaid' ? 'mermaid' : `widget:${pin.kind}`;
      lines.push(`## ${pin.title}`, '', '```' + fence, pin.payload, '```', '');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeProject.name.replace(/[^\w.-]+/g, '_')}-notes.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-slate-200 bg-white">
      {/* 顶部 Tab */}
      <div className="flex border-b border-slate-200 p-1.5">
        <button
          type="button"
          onClick={() => setTab('files')}
          className={`flex-1 rounded-md py-1 text-xs font-medium transition ${
            tab === 'files'
              ? 'bg-slate-900 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          文件与会话
        </button>
        <button
          type="button"
          onClick={() => setTab('pins')}
          className={`flex-1 rounded-md py-1 text-xs font-medium transition ${
            tab === 'pins'
              ? 'bg-slate-900 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          知识板 ({pins.length})
        </button>
      </div>

      {!activeProjectId ? (
        <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-slate-400">
          请先导入本地目录或 GitHub 仓库
        </div>
      ) : tab === 'files' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* 项目文件树 */}
          <div className="min-h-0 flex-1 overflow-y-auto py-1.5">
            <div className="flex items-center justify-between px-3 pb-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                项目文件
              </span>
              {isClosedBookInterview && (
                <span
                  className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700"
                  title="模拟面试闭卷中，点击文件将临时解除闭卷"
                >
                  <EyeOff className="h-2.5 w-2.5" />
                  闭卷中
                </span>
              )}
            </div>
            {rootNodes.length === 0 ? (
              <div className="px-3 py-2 text-xs text-slate-400">空目录</div>
            ) : (
              rootNodes.map((node) => (
                <TreeItem
                  key={node.path}
                  projectId={activeProjectId}
                  node={node}
                  depth={0}
                  activeFilePath={activeFilePath}
                  onSelectFile={(p) => void openFile(p)}
                />
              ))
            )}
          </div>

          {/* 底部学习与模拟面试会话切换区 */}
          <div className="max-h-60 shrink-0 border-t border-slate-200 bg-slate-50/70">
            <div className="flex items-center justify-between px-3 py-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                会话列表
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onOpenInterview}
                  className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100"
                  title="发起一场项目模拟面试"
                >
                  <GraduationCap className="h-3 w-3" />
                  面试
                </button>
                <button
                  type="button"
                  onClick={() => void createSession('claude', settings?.defaultReadOnly ?? true)}
                  className="inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-blue-50 hover:text-blue-700"
                  title="新建 Claude Code 学习会话"
                >
                  <Plus className="h-3 w-3" />
                  CC
                </button>
                <button
                  type="button"
                  onClick={() => void createSession('codex', settings?.defaultReadOnly ?? true)}
                  className="inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-emerald-50 hover:text-emerald-700"
                  title="新建 Codex 学习会话"
                >
                  <Plus className="h-3 w-3" />
                  CX
                </button>
              </div>
            </div>
            <div className="max-h-44 overflow-y-auto px-1.5 pb-2">
              {sessions.map((sess) => {
                const active = sess.id === activeSessionId;
                const isInterview = sess.mode === 'interview';
                return (
                  <div
                    key={sess.id}
                    className={`group flex items-center justify-between rounded-md px-2 py-1.5 text-xs ${
                      active
                        ? isInterview
                          ? 'bg-indigo-50 font-medium text-indigo-800'
                          : 'bg-blue-50 font-medium text-blue-800'
                        : 'text-slate-600 hover:bg-slate-200/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void selectSession(sess.id)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {isInterview ? (
                        <GraduationCap className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                      ) : (
                        <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-60" />
                      )}
                      <span className="truncate">{sess.title}</span>
                    </button>
                    {isInterview && (
                      <span className="ml-1 shrink-0 rounded bg-indigo-100 px-1 py-0.2 text-[10px] font-medium text-indigo-700">
                        面试
                      </span>
                    )}
                    <span className="ml-1 shrink-0 rounded bg-slate-200/80 px-1 py-0.2 text-[10px] uppercase text-slate-600">
                      {sess.engine === 'claude' ? 'CC' : 'CX'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void deleteSession(sess.id)}
                      className="ml-1 hidden rounded p-0.5 text-slate-400 hover:text-rose-600 group-hover:inline-flex"
                      title="删除会话"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
            <span className="text-[11px] text-slate-500">已收藏的可交互图解</span>
            <button
              type="button"
              disabled={pins.length === 0}
              onClick={handleExportPins}
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <Download className="h-3 w-3" />
              导出 MD
            </button>
          </div>
          <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
            {pins.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                在对话中点击任意组件右上角的「钉选」即可保存到这里
              </div>
            ) : (
              pins.map((pin) => (
                <div
                  key={pin.id}
                  className="group rounded-lg border border-slate-200 bg-slate-50 p-2.5 hover:border-blue-300 hover:bg-blue-50/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewPin(pin)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1 text-xs font-medium text-slate-800">
                        <Pin className="h-3 w-3 shrink-0 text-blue-600" />
                        <span className="truncate">{pin.title}</span>
                      </div>
                      <div className="mt-1 font-mono text-[10px] text-slate-500">{pin.kind}</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void deletePin(pin.id)}
                      className="rounded p-1 text-slate-400 opacity-0 hover:text-rose-600 group-hover:opacity-100"
                      title="取消钉选"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 知识板卡片交互预览弹窗 */}
      {previewPin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-6">
          <div className="relative max-h-[90vh] w-full max-w-4xl overflow-auto rounded-xl bg-white p-4 shadow-2xl">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-800">
                知识板预览：{previewPin.title}
              </span>
              <button
                type="button"
                onClick={() => setPreviewPin(null)}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <WidgetRenderer
              allowPin={false}
              block={{
                id: previewPin.id,
                mode: previewPin.mode,
                kind: previewPin.kind,
                payload: previewPin.payload,
                complete: true,
              }}
            />
          </div>
        </div>
      )}
    </aside>
  );
};
