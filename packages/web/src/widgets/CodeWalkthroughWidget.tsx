/**
 * 原生交互组件：多文件核心代码导读。
 * 按阅读顺序分标签展示关键源码片段与原理解析，支持一键在右侧源码查看器打开完整文件。
 */

import type { CodeWalkthroughData } from '@codelearn/shared';
import { FileCode2 } from 'lucide-react';
import React, { useState } from 'react';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';

interface Props {
  data: CodeWalkthroughData;
}

export const CodeWalkthroughWidget: React.FC<Props> = ({ data }) => {
  const openFile = useWorkbenchStore((s) => s.openFile);
  const [activeIdx, setActiveIdx] = useState(0);
  const current = data.items[Math.min(activeIdx, data.items.length - 1)];

  return (
    <div className="space-y-2.5">
      {data.description && <p className="text-xs text-slate-600">{data.description}</p>}

      <div className="flex flex-wrap gap-1.5">
        {data.items.map((item, idx) => (
          <button
            key={`${item.filePath}_${idx}`}
            type="button"
            onClick={() => setActiveIdx(idx)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
              idx === activeIdx
                ? 'border-blue-500 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
            }`}
          >
            {idx + 1}. {item.title}
          </button>
        ))}
      </div>

      {current && (
        <div className="overflow-hidden rounded-lg border border-slate-200">
          <div className="flex items-center justify-between bg-slate-100 px-3 py-1.5 text-xs">
            <span className="font-mono text-slate-700">
              {current.filePath}
              {current.startLine ? `:${current.startLine}` : ''}
              {current.endLine && current.endLine !== current.startLine ? `-${current.endLine}` : ''}
            </span>
            <button
              type="button"
              onClick={() => void openFile(current.filePath, current.startLine, current.endLine)}
              className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 font-medium text-blue-700 ring-1 ring-blue-200 hover:bg-blue-50"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              打开完整文件
            </button>
          </div>
          <pre className="max-h-72 overflow-auto bg-slate-900 p-3 font-mono text-xs leading-relaxed text-slate-100">
            <code>{current.snippet}</code>
          </pre>
          <div className="bg-white p-3 text-sm leading-relaxed text-slate-700">
            {current.explanation}
          </div>
        </div>
      )}
    </div>
  );
};
