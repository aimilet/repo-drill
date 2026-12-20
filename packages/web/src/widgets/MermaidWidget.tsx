/**
 * 原生交互组件：Mermaid 图表渲染器。
 * 强制优先输出原生 SVG 文本并在 DOMPurify 中保留安全的 foreignObject 文本标签，
 * 支持比例缩放与一键导出 SVG 文件。
 */

import DOMPurify from 'dompurify';
import { Download, ZoomIn, ZoomOut } from 'lucide-react';
import mermaid from 'mermaid';
import React, { useEffect, useId, useState } from 'react';

let mermaidInitialized = false;

interface Props {
  code: string;
  onError?: (msg: string | null) => void;
}

export const MermaidWidget: React.FC<Props> = ({ code, onError }) => {
  const uid = useId().replace(/:/g, '_');
  const [svgHtml, setSvgHtml] = useState<string>('');
  const [scale, setScale] = useState(1);

  useEffect(() => {
    if (!mermaidInitialized) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        // 使用原生 SVG <text> 渲染标签，避免 <foreignObject> 在部分环境与导出 SVG 中文字丢失
        htmlLabels: false,
        flowchart: {
          htmlLabels: false,
          curve: 'basis',
        },
        theme: 'base',
        themeVariables: {
          primaryColor: '#eff6ff',
          primaryTextColor: '#0f172a',
          primaryBorderColor: '#93c5fd',
          lineColor: '#64748b',
          secondaryColor: '#f8fafc',
          tertiaryColor: '#f1f5f9',
          edgeLabelBackground: '#ffffff',
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
        },
      });
      mermaidInitialized = true;
    }

    let cancelled = false;
    const renderDiagram = async () => {
      try {
        const { svg } = await mermaid.render(`mmd_${uid}_${Date.now()}`, code);
        if (!cancelled) {
          // 同时放行 svg 与 html profile 及 foreignObject，防止特定图种的文字标签被误删，同时继续拦截 script/事件属性
          const sanitized = DOMPurify.sanitize(svg, {
            USE_PROFILES: { svg: true, svgFilters: true, html: true },
            ADD_TAGS: ['foreignObject'],
          });
          setSvgHtml(sanitized);
          onError?.(null);
        }
      } catch (err) {
        if (!cancelled) {
          setSvgHtml('');
          onError?.(err instanceof Error ? err.message : String(err));
        }
      }
    };

    void renderDiagram();
    return () => {
      cancelled = true;
    };
  }, [code, uid, onError]);

  const handleExportSvg = () => {
    if (!svgHtml) return;
    const blob = new Blob([svgHtml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'codelearn-diagram.svg';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-end gap-1">
        <button
          type="button"
          onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))))}
          className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-600 hover:bg-slate-100"
          title="缩小"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <span className="w-11 text-center font-mono text-[11px] text-slate-500">
          {Math.round(scale * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setScale((s) => Math.min(2, Number((s + 0.15).toFixed(2))))}
          className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-600 hover:bg-slate-100"
          title="放大"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!svgHtml}
          onClick={handleExportSvg}
          className="ml-1 inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 disabled:opacity-40"
        >
          <Download className="h-3 w-3" />
          导出 SVG
        </button>
      </div>

      <div className="max-h-[460px] overflow-auto rounded-lg border border-slate-200 bg-white p-4">
        {svgHtml ? (
          <div
            className="origin-top-left transition-transform [&_svg]:max-w-none"
            style={{ transform: `scale(${scale})` }}
            dangerouslySetInnerHTML={{ __html: svgHtml }}
          />
        ) : (
          <div className="py-8 text-center text-xs text-slate-400">正在渲染 Mermaid 图表...</div>
        )}
      </div>
    </div>
  );
};
