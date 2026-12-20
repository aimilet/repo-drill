/**
 * 交互组件统一注册与分发器。
 * 根据 WidgetBlockDTO 的 mode/kind 校验负载并渲染对应的原生组件或安全沙箱；
 * 生成中显示流式占位态，解析失败时平滑降级展示源码并提供一键让 AI 修复入口。
 */

import {
  parseNativeWidgetPayload,
  type ArchitectureGraphData,
  type ChartWidgetData,
  type CodeWalkthroughData,
  type InterviewReportData,
  type NativeWidgetKind,
  type QuizData,
  type SequenceStepperData,
  type WidgetBlockDTO,
} from '@codelearn/shared';
import React, { useMemo, useState } from 'react';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';
import { ArchitectureGraphWidget } from './ArchitectureGraphWidget';
import { ChartWidget } from './ChartWidget';
import { CodeWalkthroughWidget } from './CodeWalkthroughWidget';
import { InterviewReportWidget } from './InterviewReportWidget';
import { MermaidWidget } from './MermaidWidget';
import { QuizWidget } from './QuizWidget';
import { SandboxIframeWidget } from './SandboxIframeWidget';
import { SequenceStepperWidget } from './SequenceStepperWidget';
import { WidgetCard } from './WidgetCard';

interface Props {
  block: WidgetBlockDTO;
  messageId?: string | null;
  allowPin?: boolean;
}

/** 从沙箱 HTML 中尝试提取 <title> 或首行标题作为卡片名称 */
function inferSandboxTitle(html: string): string {
  const titleMatch = /<h[1-3][^>]*>([^<]{1,40})<\/h[1-3]>/i.exec(html);
  if (titleMatch && titleMatch[1].trim()) {
    return titleMatch[1].trim();
  }
  return '实时交互小工具';
}

export const WidgetRenderer: React.FC<Props> = ({ block, messageId, allowPin = true }) => {
  const sendPrompt = useWorkbenchStore((s) => s.sendPrompt);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  const parsedNative = useMemo(() => {
    if (block.mode !== 'native' || !block.complete) {
      return null;
    }
    return parseNativeWidgetPayload(block.kind as NativeWidgetKind, block.payload);
  }, [block.mode, block.kind, block.payload, block.complete]);

  const title = useMemo(() => {
    if (block.mode === 'sandbox') {
      return inferSandboxTitle(block.payload);
    }
    if (parsedNative?.ok && parsedNative.data && typeof parsedNative.data === 'object') {
      const maybeTitle = (parsedNative.data as { title?: unknown }).title;
      if (typeof maybeTitle === 'string' && maybeTitle.trim()) {
        return maybeTitle.trim();
      }
    }
    return block.kind === 'mermaid' ? 'Mermaid 示意图' : block.kind;
  }, [block.mode, block.kind, block.payload, parsedNative]);

  const effectiveError =
    runtimeError ?? (parsedNative && !parsedNative.ok ? parsedNative.error : null);

  const handleRequestFix = () => {
    if (!effectiveError) return;
    const fenceTag = block.kind === 'mermaid' ? 'mermaid' : `widget:${block.kind}`;
    void sendPrompt(
      [
        `你刚才生成的 \`${fenceTag}\` 组件在渲染时报错：${effectiveError}`,
        '请修复后重新输出一个完整可用的同类型组件代码块。原始负载如下：',
        '```',
        block.payload.slice(0, 6000),
        '```',
      ].join('\n'),
    );
  };

  if (!block.complete) {
    return (
      <WidgetCard
        title={title}
        mode={block.mode}
        kind={block.kind}
        rawPayload={block.payload}
        complete={false}
        allowPin={false}
      >
        <div className="space-y-2 py-2">
          <div className="h-3 w-1/3 animate-pulse rounded bg-slate-200" />
          <div className="h-24 w-full animate-pulse rounded-lg bg-slate-100" />
          <div className="font-mono text-[11px] text-slate-400">
            已接收 {block.payload.length} 字符，闭合代码块后自动渲染...
          </div>
        </div>
      </WidgetCard>
    );
  }

  let body: React.ReactNode;
  if (block.mode === 'sandbox') {
    body = <SandboxIframeWidget html={block.payload} onRuntimeError={setRuntimeError} />;
  } else if (!parsedNative || !parsedNative.ok) {
    body = (
      <pre className="max-h-72 overflow-auto rounded-lg bg-slate-900 p-3 font-mono text-xs text-slate-200">
        <code>{block.payload}</code>
      </pre>
    );
  } else {
    switch (block.kind) {
      case 'architecture-graph':
        body = <ArchitectureGraphWidget data={parsedNative.data as ArchitectureGraphData} />;
        break;
      case 'sequence-stepper':
        body = <SequenceStepperWidget data={parsedNative.data as SequenceStepperData} />;
        break;
      case 'code-walkthrough':
        body = <CodeWalkthroughWidget data={parsedNative.data as CodeWalkthroughData} />;
        break;
      case 'quiz':
        body = <QuizWidget data={parsedNative.data as QuizData} />;
        break;
      case 'chart':
        body = <ChartWidget data={parsedNative.data as ChartWidgetData} />;
        break;
      case 'mermaid':
        body = (
          <MermaidWidget
            code={(parsedNative.data as { code: string }).code}
            onError={setRuntimeError}
          />
        );
        break;
      case 'interview-report':
        body = <InterviewReportWidget data={parsedNative.data as InterviewReportData} />;
        break;
      default:
        body = null;
    }
  }

  return (
    <WidgetCard
      title={title}
      mode={block.mode}
      kind={block.kind}
      rawPayload={block.payload}
      complete={block.complete}
      messageId={messageId}
      allowPin={allowPin}
      errorMessage={effectiveError}
      onRequestFix={effectiveError ? handleRequestFix : undefined}
    >
      {body}
    </WidgetCard>
  );
};
