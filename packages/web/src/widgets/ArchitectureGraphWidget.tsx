/**
 * 原生交互组件：架构与依赖关系图（基于 @xyflow/react）。
 * 自动按依赖层级排布节点，点击节点可定位对应源码行或一键向 AI 追问该模块细节。
 */

import type { ArchitectureGraphData } from '@codelearn/shared';
import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import { FileCode2, MessageSquarePlus } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';

const GROUP_PALETTE = [
  { bg: '#eff6ff', border: '#93c5fd', text: '#1e3a8a' },
  { bg: '#f0fdf4', border: '#86efac', text: '#14532d' },
  { bg: '#fefce8', border: '#fde047', text: '#713f12' },
  { bg: '#faf5ff', border: '#d8b4fe', text: '#581c87' },
  { bg: '#fff1f2', border: '#fda4af', text: '#881337' },
];

/** 按边关系计算简单分层拓扑布局，避免节点重叠 */
function buildGraphLayout(data: ArchitectureGraphData): { nodes: Node[]; edges: Edge[] } {
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of data.nodes) {
    inDegree.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of data.edges) {
    if (inDegree.has(e.target) && adj.has(e.source)) {
      inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
      adj.get(e.source)!.push(e.target);
    }
  }

  const levelMap = new Map<string, number>();
  const queue: string[] = [];
  for (const n of data.nodes) {
    if ((inDegree.get(n.id) ?? 0) === 0) {
      levelMap.set(n.id, 0);
      queue.push(n.id);
    }
  }

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const currLevel = levelMap.get(curr) ?? 0;
    for (const next of adj.get(curr) ?? []) {
      const nextLevel = Math.max(levelMap.get(next) ?? 0, currLevel + 1);
      levelMap.set(next, nextLevel);
      const rem = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, rem);
      if (rem === 0) {
        queue.push(next);
      }
    }
  }

  // 处理存在环图时未被队列覆盖的节点
  for (const n of data.nodes) {
    if (!levelMap.has(n.id)) {
      levelMap.set(n.id, 1);
    }
  }

  const groupIndex = new Map<string, number>();
  const bucketRows = new Map<number, number>();

  const nodes: Node[] = data.nodes.map((n) => {
    const col = levelMap.get(n.id) ?? 0;
    const row = bucketRows.get(col) ?? 0;
    bucketRows.set(col, row + 1);

    const gKey = n.group ?? 'default';
    if (!groupIndex.has(gKey)) {
      groupIndex.set(gKey, groupIndex.size % GROUP_PALETTE.length);
    }
    const colors = GROUP_PALETTE[groupIndex.get(gKey)!];

    return {
      id: n.id,
      position: { x: col * 240 + 24, y: row * 105 + 24 },
      data: {
        label: (
          <div className="text-left">
            <div className="text-xs font-semibold leading-snug" style={{ color: colors.text }}>
              {n.label}
            </div>
            {n.filePath && (
              <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                {n.filePath}
                {n.line ? `:${n.line}` : ''}
              </div>
            )}
          </div>
        ),
      },
      style: {
        background: colors.bg,
        border: `1.5px solid ${colors.border}`,
        borderRadius: 10,
        padding: '8px 12px',
        width: 196,
        boxShadow: '0 1px 2px rgba(15, 23, 42, 0.06)',
        cursor: 'pointer',
      },
    };
  });

  const nodeIds = new Set(data.nodes.map((n) => n.id));
  const edges: Edge[] = data.edges
    .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
    .map((e, idx) => ({
      id: `edge_${idx}_${e.source}_${e.target}`,
      source: e.source,
      target: e.target,
      label: e.label,
      animated: false,
      markerEnd: { type: MarkerType.ArrowClosed, color: '#64748b' },
      style: { stroke: '#64748b', strokeWidth: 1.5 },
      labelStyle: { fontSize: 11, fill: '#475569' },
      labelBgStyle: { fill: '#ffffff', fillOpacity: 0.9 },
    }));

  return { nodes, edges };
}

interface Props {
  data: ArchitectureGraphData;
}

export const ArchitectureGraphWidget: React.FC<Props> = ({ data }) => {
  const openFile = useWorkbenchStore((s) => s.openFile);
  const sendPrompt = useWorkbenchStore((s) => s.sendPrompt);
  const [selectedId, setSelectedId] = useState<string | null>(data.nodes[0]?.id ?? null);

  const { nodes, edges } = useMemo(() => buildGraphLayout(data), [data]);
  const selectedNode = useMemo(
    () => data.nodes.find((n) => n.id === selectedId) ?? null,
    [data.nodes, selectedId],
  );

  return (
    <div className="space-y-2.5">
      {data.description && <p className="text-xs text-slate-600">{data.description}</p>}

      <div className="h-[340px] w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          onNodeClick={(_evt, node) => {
            setSelectedId(node.id);
            const target = data.nodes.find((n) => n.id === node.id);
            if (target?.filePath) {
              void openFile(target.filePath, target.line);
            }
          }}
        >
          <Background gap={16} size={1} color="#e2e8f0" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      {selectedNode && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
          <div className="min-w-0">
            <span className="font-semibold text-slate-800">{selectedNode.label}</span>
            {selectedNode.group && (
              <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600">
                {selectedNode.group}
              </span>
            )}
            {selectedNode.summary && (
              <p className="mt-0.5 text-slate-600">{selectedNode.summary}</p>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {selectedNode.filePath && (
              <button
                type="button"
                onClick={() => void openFile(selectedNode.filePath!, selectedNode.line)}
                className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 font-medium text-blue-700 hover:bg-blue-100"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                查看源码
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                void sendPrompt(
                  `请深入展开讲解架构图中的「${selectedNode.label}」模块${
                    selectedNode.filePath ? `（${selectedNode.filePath}）` : ''
                  }的核心职责、关键函数和与上下游的交互细节。`,
                )
              }
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              追问此模块
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
