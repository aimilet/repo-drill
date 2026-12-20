/**
 * 原生交互组件：Mermaid 图表渲染器。
 * 采用浏览器精准测宽的 htmlLabels + 宽松节点/层间距避免中文遮挡，
 * 支持全屏铺满、40%~350% 无裁切缩放、鼠标按住拖拽平移及一键导出 SVG。
 */

import DOMPurify from 'dompurify';
import { Download, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import mermaid from 'mermaid';
import React, { useEffect, useId, useRef, useState } from 'react';
import { useWidgetFullscreen } from './WidgetCard';

let mermaidInitialized = false;

/** 解析 SVG viewBox 原始尺寸，使缩放真正改变占位宽高，避免 transform 放大时内容被裁切 */
function extractSvgDimensions(svgText: string): { width: number; height: number } | null {
  const vbMatch = /viewBox="[\d.+-]+\s+[\d.+-]+\s+([\d.]+)\s+([\d.]+)"/i.exec(svgText);
  if (vbMatch) {
    const w = Number(vbMatch[1]);
    const h = Number(vbMatch[2]);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: w, height: h };
    }
  }
  return null;
}

interface Props {
  code: string;
  onError?: (msg: string | null) => void;
}

export const MermaidWidget: React.FC<Props> = ({ code, onError }) => {
  const uid = useId().replace(/:/g, '_');
  const isFullscreen = useWidgetFullscreen();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{ active: boolean; startX: number; startY: number; sl: number; st: number }>({
    active: false,
    startX: 0,
    startY: 0,
    sl: 0,
    st: 0,
  });

  const [svgHtml, setSvgHtml] = useState<string>('');
  const [svgDims, setSvgDims] = useState<{ width: number; height: number } | null>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    if (!mermaidInitialized) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        // 使用浏览器真实排版测算中文宽高，避免 SVG <text> 估算偏窄导致文字溢出被方框或线条遮挡
        htmlLabels: true,
        flowchart: {
          htmlLabels: true,
          useMaxWidth: false,
          nodeSpacing: 64,
          rankSpacing: 86,
          padding: 18,
          wrappingWidth: 210,
          curve: 'basis',
        },
        sequence: {
          useMaxWidth: false,
          actorMargin: 70,
          boxMargin: 16,
          messageMargin: 42,
        },
        theme: 'base',
        themeVariables: {
          fontSize: '14px',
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
          // 对齐 mermaid.core.mjs 官方净化配置：必须显式声明 HTML_INTEGRATION_POINTS.foreignobject，否则 DOMPurify 3.x 会剥离 foreignObject 内所有中文标签
          const sanitized = DOMPurify.sanitize(svg, {
            USE_PROFILES: { svg: true, svgFilters: true, html: true },
            ADD_TAGS: ['foreignObject', 'foreignobject'],
            ADD_ATTR: ['xmlns', 'dominant-baseline'],
            HTML_INTEGRATION_POINTS: { foreignobject: true },
          });
          setSvgDims(extractSvgDimensions(sanitized));
          setSvgHtml(sanitized);
          onError?.(null);
        }
      } catch (err) {
        if (!cancelled) {
          setSvgHtml('');
          setSvgDims(null);
          onError?.(err instanceof Error ? err.message : String(err));
        }
      }
    };

    void renderDiagram();
    return () => {
      cancelled = true;
    };
  }, [code, uid, onError]);

  // 进入全屏时若当前仍是默认比例，适度放大方便阅读
  useEffect(() => {
    setScale(isFullscreen ? 1.25 : 1);
  }, [isFullscreen]);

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

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || e.button !== 0) return;
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      sl: el.scrollLeft,
      st: el.scrollTop,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    const st = dragStateRef.current;
    if (!el || !st.active) return;
    el.scrollLeft = st.sl - (e.clientX - st.startX);
    el.scrollTop = st.st - (e.clientY - st.startY);
  };

  const stopDrag = () => {
    dragStateRef.current.active = false;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.15 : -0.15;
    setScale((s) => Math.max(0.4, Math.min(3.5, Number((s + delta).toFixed(2)))));
  };

  const scaledWidth = svgDims ? Math.round(svgDims.width * scale) : undefined;
  const scaledHeight = svgDims ? Math.round(svgDims.height * scale) : undefined;

  return (
    <div className={isFullscreen ? 'flex min-h-0 flex-1 flex-col gap-2' : 'space-y-2'}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-slate-400">
          支持鼠标按住拖拽平移、Ctrl + 滚轮缩放，点击右上角「全屏」可铺满窗口查看
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.4, Number((s - 0.2).toFixed(2))))}
            className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-600 hover:bg-slate-100"
            title="缩小"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="w-12 text-center font-mono text-[11px] text-slate-600">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(3.5, Number((s + 0.2).toFixed(2))))}
            className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-600 hover:bg-slate-100"
            title="放大"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setScale(1)}
            className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-600 hover:bg-slate-100"
            title="重置为 100%"
          >
            <RotateCcw className="h-3.5 w-3.5" />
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
      </div>

      <div
        ref={scrollRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={stopDrag}
        onMouseLeave={stopDrag}
        onWheel={handleWheel}
        className={`mermaid-canvas cursor-grab overflow-auto rounded-lg border border-slate-200 bg-white p-5 active:cursor-grabbing ${
          isFullscreen ? 'min-h-0 flex-1' : 'max-h-[520px]'
        }`}
      >
        {svgHtml ? (
          <div
            className="inline-block"
            style={
              scaledWidth && scaledHeight
                ? { width: `${scaledWidth}px`, height: `${scaledHeight}px` }
                : { transform: `scale(${scale})`, transformOrigin: 'top left' }
            }
          >
            <div
              className="h-full w-full [&>svg]:h-full [&>svg]:w-full [&>svg]:max-w-none"
              dangerouslySetInnerHTML={{ __html: svgHtml }}
            />
          </div>
        ) : (
          <div className="py-8 text-center text-xs text-slate-400">正在渲染 Mermaid 图表...</div>
        )}
      </div>
    </div>
  );
};
