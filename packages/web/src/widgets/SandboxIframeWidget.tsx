/**
 * 自由交互沙箱组件（widget:interactive-html）。
 * 将 AI 实时生成的 HTML/CSS/JS 隔离在 `sandbox="allow-scripts"` 的 iframe 中运行，
 * 实施严格 CSP（禁止外联）并注入 window.learnBridge 与宿主进行受控 postMessage 通信。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';

interface Props {
  html: string;
  onRuntimeError?: (errorMessage: string | null) => void;
}

/** 构造带严格 CSP、离线基础样式与 learnBridge 通信脚本的沙箱完整文档 */
function buildSandboxSrcDoc(userHtml: string, assetOrigin: string): string {
  const csp = [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${assetOrigin}/sandbox-libs/`,
    `style-src 'unsafe-inline' ${assetOrigin}/sandbox-libs/`,
    'img-src data: blob:',
    'font-src data:',
    "connect-src 'none'",
  ].join('; ');

  const bridgeScript = `
(function () {
  function post(action, payload) {
    window.parent.postMessage({ __codelearnBridge: true, action: action, payload: payload }, '*');
  }
  window.learnBridge = Object.freeze({
    openFile: function (path, startLine, endLine) {
      if (typeof path === 'string' && path.trim()) {
        post('openFile', { path: path, startLine: startLine, endLine: endLine });
      }
    },
    askAI: function (prompt, context) {
      if (typeof prompt === 'string' && prompt.trim()) {
        post('askAI', { prompt: prompt, context: context });
      }
    },
    resize: function (height) {
      var h = Number(height);
      if (Number.isFinite(h) && h > 0) {
        post('resize', { height: h });
      }
    }
  });
  window.addEventListener('error', function (e) {
    post('error', { message: e.message || '沙箱脚本执行异常' });
  });
  window.addEventListener('unhandledrejection', function (e) {
    var msg = e && e.reason ? (e.reason.message || String(e.reason)) : '未处理的 Promise 异常';
    post('error', { message: msg });
  });
  function reportHeight() {
    var h = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
    if (h > 0) post('resize', { height: h });
  }
  window.addEventListener('load', function () {
    reportHeight();
    if (typeof ResizeObserver !== 'undefined' && document.body) {
      new ResizeObserver(reportHeight).observe(document.body);
    }
  });
})();`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <link rel="stylesheet" href="${assetOrigin}/sandbox-libs/base.css" />
  <script>${bridgeScript}</script>
</head>
<body>
${userHtml}
</body>
</html>`;
}

export const SandboxIframeWidget: React.FC<Props> = ({ html, onRuntimeError }) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const openFile = useWorkbenchStore((s) => s.openFile);
  const sendPrompt = useWorkbenchStore((s) => s.sendPrompt);
  const [height, setHeight] = useState(280);

  const assetOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3721';
  const srcDoc = useMemo(() => buildSandboxSrcDoc(html, assetOrigin), [html, assetOrigin]);

  useEffect(() => {
    onRuntimeError?.(null);
  }, [html, onRuntimeError]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      // 严格校验消息来源仅限当前组件挂载的 iframe 实例
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) {
        return;
      }
      const data = event.data as
        | { __codelearnBridge?: boolean; action?: string; payload?: Record<string, unknown> }
        | null;
      if (!data || data.__codelearnBridge !== true || typeof data.action !== 'string') {
        return;
      }

      const payload = data.payload ?? {};
      if (data.action === 'resize' && typeof payload.height === 'number') {
        const clamped = Math.max(140, Math.min(760, Math.ceil(payload.height) + 12));
        setHeight(clamped);
        return;
      }
      if (data.action === 'openFile' && typeof payload.path === 'string') {
        const startLine = typeof payload.startLine === 'number' ? payload.startLine : undefined;
        const endLine = typeof payload.endLine === 'number' ? payload.endLine : undefined;
        void openFile(payload.path, startLine, endLine);
        return;
      }
      if (data.action === 'askAI' && typeof payload.prompt === 'string') {
        const ctxText =
          payload.context && typeof payload.context === 'object'
            ? `\n\n附带交互上下文：\n\`\`\`json\n${JSON.stringify(payload.context, null, 2)}\n\`\`\``
            : '';
        void sendPrompt(`${payload.prompt}${ctxText}`);
        return;
      }
      if (data.action === 'error' && typeof payload.message === 'string') {
        onRuntimeError?.(payload.message);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [openFile, sendPrompt, onRuntimeError]);

  return (
    <iframe
      ref={iframeRef}
      title="交互式学习沙箱"
      // 严禁添加 allow-same-origin，阻断沙箱访问宿主 Cookie/DOM/Storage
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      style={{ height: `${height}px` }}
      className="w-full rounded-lg border border-slate-200 bg-white transition-[height] duration-150"
    />
  );
};
