/**
 * 右侧只读源码查看器。
 * 使用 Shiki 进行语法高亮，支持目标行号定位高亮与自动滚动，
 * 以及划选代码后一键发起「解释这段代码 / 画执行时序图」追问。
 */

import { FileCode2, GitBranch, MessageSquarePlus, X } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { codeToTokens, type ThemedToken } from 'shiki';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';

export const CodeViewer: React.FC = () => {
  const codePanel = useWorkbenchStore((s) => s.codePanel);
  const closeCodePanel = useWorkbenchStore((s) => s.closeCodePanel);
  const sendPrompt = useWorkbenchStore((s) => s.sendPrompt);

  const [tokenLines, setTokenLines] = useState<ThemedToken[][] | null>(null);
  const [selectedSnippet, setSelectedSnippet] = useState<string>('');
  const highlightRowRef = useRef<HTMLTableRowElement | null>(null);

  const rawLines = useMemo(
    () => (codePanel.file ? codePanel.file.content.split(/\r?\n/) : []),
    [codePanel.file],
  );

  useEffect(() => {
    const file = codePanel.file;
    if (!file) {
      setTokenLines(null);
      return;
    }
    let cancelled = false;
    setTokenLines(null);

    const runHighlight = async () => {
      try {
        const res = await codeToTokens(file.content, {
          lang: file.language as Parameters<typeof codeToTokens>[1]['lang'],
          theme: 'github-light',
        });
        if (!cancelled) setTokenLines(res.tokens);
      } catch {
        // 遇到 Shiki 不支持的语言标识时退回纯文本展示
        if (!cancelled) setTokenLines(null);
      }
    };

    void runHighlight();
    return () => {
      cancelled = true;
    };
  }, [codePanel.file]);

  useEffect(() => {
    if (codePanel.highlightStart && highlightRowRef.current) {
      highlightRowRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [codePanel.highlightStart, codePanel.file?.path, tokenLines]);

  if (!codePanel.open) {
    return null;
  }

  const handleMouseUp = () => {
    const text = window.getSelection()?.toString().trim() ?? '';
    setSelectedSnippet(text.length >= 6 ? text.slice(0, 3000) : '');
  };

  const askAboutSelection = (mode: 'explain' | 'sequence') => {
    if (!codePanel.file || !selectedSnippet) return;
    const prefix =
      mode === 'explain'
        ? `请结合上下文解释文件 \`${codePanel.file.path}\` 中这段代码的核心逻辑与设计意图：`
        : `请用 \`widget:sequence-stepper\` 步进图解文件 \`${codePanel.file.path}\` 中这段代码的执行流程：`;
    void sendPrompt(`${prefix}\n\`\`\`${codePanel.file.language}\n${selectedSnippet}\n\`\`\``);
    setSelectedSnippet('');
    window.getSelection()?.removeAllRanges();
  };

  return (
    <section className="flex h-full w-[42%] max-w-[680px] min-w-[320px] shrink-0 flex-col border-l border-slate-200 bg-white">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <FileCode2 className="h-4 w-4 shrink-0 text-blue-600" />
          <span className="truncate font-mono text-xs font-medium text-slate-800">
            {codePanel.file?.path ?? '源码查看器'}
          </span>
          {codePanel.highlightStart && (
            <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800">
              L{codePanel.highlightStart}
              {codePanel.highlightEnd && codePanel.highlightEnd !== codePanel.highlightStart
                ? `-${codePanel.highlightEnd}`
                : ''}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={closeCodePanel}
          className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
          title="收起源码面板"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* 划选代码追问浮条 */}
      {selectedSnippet && codePanel.file && (
        <div className="flex items-center justify-between gap-2 border-b border-blue-200 bg-blue-50 px-3 py-1.5 text-xs">
          <span className="truncate text-blue-800">已选中 {selectedSnippet.length} 字符源码</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => askAboutSelection('explain')}
              className="inline-flex items-center gap-1 rounded bg-blue-600 px-2 py-1 font-medium text-white hover:bg-blue-700"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              解释这段代码
            </button>
            <button
              type="button"
              onClick={() => askAboutSelection('sequence')}
              className="inline-flex items-center gap-1 rounded border border-blue-300 bg-white px-2 py-1 font-medium text-blue-700 hover:bg-blue-100"
            >
              <GitBranch className="h-3.5 w-3.5" />
              画执行步进图
            </button>
          </div>
        </div>
      )}

      {codePanel.file?.truncated && (
        <div className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
          文件超过 1MB，仅展示前 1MB 内容。
        </div>
      )}

      <div className="flex-1 overflow-auto font-mono text-xs" onMouseUp={handleMouseUp}>
        {codePanel.loading ? (
          <div className="p-6 text-center text-slate-400">正在加载源码...</div>
        ) : codePanel.error ? (
          <div className="p-6 text-center text-rose-600">{codePanel.error}</div>
        ) : codePanel.file ? (
          <table className="w-full border-collapse">
            <tbody>
              {rawLines.map((plainLine, idx) => {
                const lineNum = idx + 1;
                const isHighlighted =
                  codePanel.highlightStart !== null &&
                  lineNum >= codePanel.highlightStart &&
                  lineNum <= (codePanel.highlightEnd ?? codePanel.highlightStart);
                const tokens = tokenLines?.[idx];

                return (
                  <tr
                    key={lineNum}
                    ref={lineNum === codePanel.highlightStart ? highlightRowRef : undefined}
                    className={isHighlighted ? 'bg-amber-100/80' : 'hover:bg-slate-50'}
                  >
                    <td className="w-12 select-none border-r border-slate-100 px-2.5 py-0.5 text-right text-[11px] text-slate-400">
                      {lineNum}
                    </td>
                    <td className="whitespace-pre px-3 py-0.5 leading-5">
                      {tokens
                        ? tokens.map((tk, tIdx) => (
                            <span key={tIdx} style={{ color: tk.color }}>
                              {tk.content}
                            </span>
                          ))
                        : plainLine || ' '}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}
      </div>
    </section>
  );
};
