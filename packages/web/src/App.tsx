/**
 * CodeLearn Studio 根应用组件。
 * 负责启动初始化（环境检测、设置与项目加载）、三栏工作台布局拼装以及弹窗和轻提示展示。
 */

import React, { useEffect, useState } from 'react';
import { ChatPanel } from './components/ChatPanel';
import { CodeViewer } from './components/CodeViewer';
import { ImportProjectModal } from './components/ImportProjectModal';
import { InterviewSetupModal } from './components/InterviewSetupModal';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { useWorkbenchStore } from './stores/useWorkbenchStore';

export const App: React.FC = () => {
  const bootstrap = useWorkbenchStore((s) => s.bootstrap);
  const toast = useWorkbenchStore((s) => s.toast);

  const [importOpen, setImportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [interviewOpen, setInterviewOpen] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    bootstrap().catch((err) => {
      setBootError(err instanceof Error ? err.message : '无法连接本地服务端');
    });
  }, [bootstrap]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50">
      <TopBar
        onOpenImport={() => setImportOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenInterview={() => setInterviewOpen(true)}
      />

      {bootError && (
        <div className="border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
          初始化失败：{bootError}（请确认后端服务已启动在 127.0.0.1:3721）
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar onOpenInterview={() => setInterviewOpen(true)} />
        <ChatPanel
          onOpenImport={() => setImportOpen(true)}
          onOpenInterview={() => setInterviewOpen(true)}
        />
        <CodeViewer />
      </div>

      <ImportProjectModal open={importOpen} onClose={() => setImportOpen(false)} />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <InterviewSetupModal open={interviewOpen} onClose={() => setInterviewOpen(false)} />

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
};
