/**
 * 原生交互组件：分层架构与依赖关系图（基于 @xyflow/react）。
 * 支持「宏观大模块分层概览」与「点击任意大模块原地展开/下钻子模块」，
 * 兼容新版 groups+nodes 分层协议与旧版平铺节点数据，使用正交 smoothstep 连线减少视觉杂乱。
 */

import type { ArchitectureGraphData } from '@codelearn/shared';
import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Layers,
  Maximize,
  MessageSquarePlus,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';
import { useWidgetFullscreen } from './WidgetCard';

/** 按层级赋予柔和且区分度高的色板 */
const LAYER_PALETTE = [
  { bg: '#eff6ff', headerBg: '#dbeafe', border: '#93c5fd', text: '#1e3a8a', badge: '#2563eb' },
  { bg: '#f0fdf4', headerBg: '#dcfce7', border: '#86efac', text: '#14532d', badge: '#16a34a' },
  { bg: '#faf5ff', headerBg: '#f3e8ff', border: '#d8b4fe', text: '#581c87', badge: '#9333ea' },
  { bg: '#fffbeb', headerBg: '#fef3c7', border: '#fcd34d', text: '#78350f', badge: '#d97706' },
  { bg: '#fff1f2', headerBg: '#ffe4e6', border: '#fda4af', text: '#881337', badge: '#e11d48' },
];

type ArchNodeItem = ArchitectureGraphData['nodes'][number];

interface MacroGroup {
  id: string;
  label: string;
  summary?: string;
  layer: number;
  children: ArchNodeItem[];
}

/** 将任意输入数据归一化为按 layer 分层的宏观大模块列表 */
function normalizeMacroGroups(data: ArchitectureGraphData): MacroGroup[] {
  const groupMap = new Map<string, MacroGroup>();

  if (data.groups && data.groups.length > 0) {
    data.groups.forEach((g, idx) => {
      groupMap.set(g.id, {
        id: g.id,
        label: g.label,
        summary: g.summary,
        layer: g.layer ?? idx,
        children: [],
      });
    });
  }

  for (const node of data.nodes) {
    const rawGroupId = node.parentId ?? node.group;
    if (rawGroupId && groupMap.has(rawGroupId)) {
      groupMap.get(rawGroupId)!.children.push(node);
      continue;
    }

    const fallbackKey = rawGroupId?.trim() || 'core_modules';
    if (!groupMap.has(fallbackKey)) {
      groupMap.set(fallbackKey, {
        id: fallbackKey,
        label: rawGroupId?.trim() || '核心模块',
        layer: node.layer ?? groupMap.size,
        children: [],
      });
    }
    groupMap.get(fallbackKey)!.children.push(node);
  }

  return Array.from(groupMap.values()).sort((a, b) => a.layer - b.layer);
}

/** 根据当前展开状态生成层次分明的 React Flow 节点与正交边 */
function buildHierarchicalFlow(
  data: ArchitectureGraphData,
  macroGroups: MacroGroup[],
  expandedIds: Set<string>,
  onToggleGroup: (groupId: string) => void,
): { nodes: Node[]; edges: Edge[] } {
  const flowNodes: Node[] = [];
  const nodeToGroup = new Map<string, string>();
  for (const g of macroGroups) {
    for (const c of g.children) {
      nodeToGroup.set(c.id, g.id);
    }
  }

  // 按 layer 归桶：同层横向并排，不同层自上而下排布
  const layerBuckets = new Map<number, MacroGroup[]>();
  for (const g of macroGroups) {
    const list = layerBuckets.get(g.layer) ?? [];
    list.push(g);
    layerBuckets.set(g.layer, list);
  }
  const sortedLayers = Array.from(layerBuckets.keys()).sort((a, b) => a - b);

  const CHILD_W = 192;
  const CHILD_H = 68;
  const CHILD_GAP_X = 18;
  const CHILD_GAP_Y = 16;
  const PAD_X = 18;
  const HEADER_H = 54;
  const PAD_BOTTOM = 18;
  const GROUP_GAP_X = 36;
  const LAYER_GAP_Y = 58;

  let currentY = 24;

  sortedLayers.forEach((layerNum, layerIdx) => {
    const rowGroups = layerBuckets.get(layerNum)!;
    const colors = LAYER_PALETTE[layerIdx % LAYER_PALETTE.length];

    // 先测算每个大模块的宽高，再做该层水平居中对齐
    const measured = rowGroups.map((g) => {
      const isExpanded = expandedIds.has(g.id) && g.children.length > 0;
      if (!isExpanded) {
        return { group: g, isExpanded: false, width: 290, height: g.summary ? 96 : 74, cols: 1 };
      }
      const cols = Math.min(3, Math.max(1, g.children.length));
      const rows = Math.ceil(g.children.length / cols);
      const width = Math.max(290, PAD_X * 2 + cols * CHILD_W + (cols - 1) * CHILD_GAP_X);
      const height = HEADER_H + rows * CHILD_H + (rows - 1) * CHILD_GAP_Y + PAD_BOTTOM;
      return { group: g, isExpanded: true, width, height, cols };
    });

    const totalRowWidth =
      measured.reduce((sum, m) => sum + m.width, 0) + (measured.length - 1) * GROUP_GAP_X;
    let currentX = Math.max(24, (780 - totalRowWidth) / 2);
    let maxRowHeight = 0;

    for (const m of measured) {
      const { group, isExpanded, width, height, cols } = m;
      const groupNodeId = `group::${group.id}`;
      const childCount = group.children.length;

      flowNodes.push({
        id: groupNodeId,
        position: { x: currentX, y: currentY },
        data: {
          label: (
            <div className="w-full text-left">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold text-white"
                    style={{ background: colors.badge }}
                  >
                    L{layerIdx + 1}
                  </span>
                  <span className="truncate text-xs font-bold" style={{ color: colors.text }}>
                    {group.label}
                  </span>
                </div>
                {childCount > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleGroup(group.id);
                    }}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-white"
                  >
                    {isExpanded ? (
                      <>
                        <ChevronDown className="h-3 w-3" />
                        收起
                      </>
                    ) : (
                      <>
                        <ChevronRight className="h-3 w-3" />
                        展开 ({childCount})
                      </>
                    )}
                  </button>
                )}
              </div>
              {group.summary && (
                <div className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-600">
                  {group.summary}
                </div>
              )}
            </div>
          ),
        },
        style: {
          width,
          height,
          background: isExpanded ? colors.bg : colors.headerBg,
          border: `1.5px solid ${colors.border}`,
          borderRadius: 12,
          padding: '10px 12px',
          display: 'flex',
          alignItems: 'flex-start',
          boxShadow: '0 2px 6px rgba(15, 23, 42, 0.06)',
          cursor: 'pointer',
        },
      });

      if (isExpanded) {
        group.children.forEach((child, cIdx) => {
          const col = cIdx % cols;
          const row = Math.floor(cIdx / cols);
          flowNodes.push({
            id: child.id,
            parentId: groupNodeId,
            extent: 'parent',
            position: {
              x: PAD_X + col * (CHILD_W + CHILD_GAP_X),
              y: HEADER_H + row * (CHILD_H + CHILD_GAP_Y),
            },
            data: {
              label: (
                <div className="text-left">
                  <div className="truncate text-xs font-semibold text-slate-800">{child.label}</div>
                  {child.summary ? (
                    <div className="mt-0.5 truncate text-[10px] text-slate-500">{child.summary}</div>
                  ) : child.filePath ? (
                    <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                      {child.filePath}
                      {child.line ? `:${child.line}` : ''}
                    </div>
                  ) : null}
                </div>
              ),
            },
            style: {
              width: CHILD_W,
              height: CHILD_H,
              background: '#ffffff',
              border: `1px solid ${colors.border}`,
              borderRadius: 9,
              padding: '8px 10px',
              boxShadow: '0 1px 2px rgba(15, 23, 42, 0.05)',
              cursor: 'pointer',
            },
          });
        });
      }

      currentX += width + GROUP_GAP_X;
      maxRowHeight = Math.max(maxRowHeight, height);
    }

    currentY += maxRowHeight + LAYER_GAP_Y;
  });

  // 构造连线：若起止节点所在大模块处于折叠态，自动聚合到大模块边界并去重，避免蜘蛛网连线
  const resolveEndpoint = (rawId: string): string | null => {
    const groupMatch = macroGroups.find((g) => g.id === rawId);
    if (groupMatch) {
      return `group::${groupMatch.id}`;
    }
    const parentGroupId = nodeToGroup.get(rawId);
    if (!parentGroupId) return null;
    return expandedIds.has(parentGroupId) ? rawId : `group::${parentGroupId}`;
  };

  const edgeBuckets = new Map<string, { source: string; target: string; labels: Set<string> }>();
  for (const e of data.edges) {
    const src = resolveEndpoint(e.source);
    const tgt = resolveEndpoint(e.target);
    if (!src || !tgt || src === tgt) continue;
    const key = `${src}=>${tgt}`;
    if (!edgeBuckets.has(key)) {
      edgeBuckets.set(key, { source: src, target: tgt, labels: new Set() });
    }
    if (e.label?.trim()) {
      edgeBuckets.get(key)!.labels.add(e.label.trim());
    }
  }

  const flowEdges: Edge[] = Array.from(edgeBuckets.values()).map((eb, idx) => {
    const labelList = Array.from(eb.labels);
    const label =
      labelList.length === 0
        ? undefined
        : labelList.length <= 2
          ? labelList.join(' / ')
          : `${labelList[0]} 等 ${labelList.length} 项`;
    return {
      id: `e_${idx}_${eb.source}_${eb.target}`,
      source: eb.source,
      target: eb.target,
      type: 'smoothstep',
      label,
      markerEnd: { type: MarkerType.ArrowClosed, color: '#64748b' },
      style: { stroke: '#64748b', strokeWidth: 1.6 },
      labelStyle: { fontSize: 11, fill: '#334155', fontWeight: 500 },
      labelBgStyle: { fill: '#ffffff', fillOpacity: 0.92 },
      labelBgPadding: [4, 2] as [number, number],
      labelBgBorderRadius: 4,
    };
  });

  return { nodes: flowNodes, edges: flowEdges };
}

interface InnerProps {
  data: ArchitectureGraphData;
}

const ArchitectureGraphInner: React.FC<InnerProps> = ({ data }) => {
  const openFile = useWorkbenchStore((s) => s.openFile);
  const sendPrompt = useWorkbenchStore((s) => s.sendPrompt);
  const isFullscreen = useWidgetFullscreen();
  const { fitView } = useReactFlow();

  const macroGroups = useMemo(() => normalizeMacroGroups(data), [data]);
  // 只有 1 个分组且节点很少时默认展开，多分组时默认折叠为清爽宏观视图
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
    macroGroups.length === 1 && data.nodes.length <= 6
      ? new Set([macroGroups[0].id])
      : new Set<string>(),
  );
  const [selectedTarget, setSelectedTarget] = useState<
    | { kind: 'group'; group: MacroGroup }
    | { kind: 'node'; node: ArchNodeItem }
    | null
  >(() => (macroGroups[0] ? { kind: 'group', group: macroGroups[0] } : null));

  const toggleGroup = (groupId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const expandAll = () => setExpandedIds(new Set(macroGroups.map((g) => g.id)));
  const collapseAll = () => setExpandedIds(new Set());

  const { nodes, edges } = useMemo(
    () => buildHierarchicalFlow(data, macroGroups, expandedIds, toggleGroup),
    [data, macroGroups, expandedIds],
  );

  // 展开/收起模块后自动调整视角，保证所有大模块清晰居中
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.18, duration: 220 });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [expandedIds, fitView]);

  const allExpanded = macroGroups.length > 0 && expandedIds.size === macroGroups.length;

  return (
    <div className={isFullscreen ? 'flex min-h-0 flex-1 flex-col gap-2.5' : 'space-y-2.5'}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-600">
          {data.description || '点击任意大模块可原地展开内部子模块，点击子模块可定位对应源码。'}
        </p>
        <div className="flex shrink-0 items-center gap-1 text-[11px]">
          <button
            type="button"
            onClick={collapseAll}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
              expandedIds.size === 0
                ? 'bg-slate-900 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Layers className="h-3 w-3" />
            宏观大模块
          </button>
          <button
            type="button"
            onClick={expandAll}
            className={`rounded-md px-2 py-1 font-medium transition ${
              allExpanded
                ? 'bg-slate-900 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            展开全部子模块
          </button>
          <button
            type="button"
            onClick={() => void fitView({ padding: 0.18, duration: 220 })}
            className="rounded-md border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100"
            title="复位自适应视角"
          >
            <Maximize className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div
        className={`w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-50 ${
          isFullscreen ? 'min-h-0 flex-1' : 'h-[400px]'
        }`}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          fitView
          fitViewOptions={{ padding: 0.18 }}
          onNodeClick={(_evt, flowNode) => {
            if (flowNode.id.startsWith('group::')) {
              const gid = flowNode.id.slice('group::'.length);
              const g = macroGroups.find((item) => item.id === gid);
              if (g) {
                setSelectedTarget({ kind: 'group', group: g });
                toggleGroup(g.id);
              }
              return;
            }
            const target = data.nodes.find((n) => n.id === flowNode.id);
            if (target) {
              setSelectedTarget({ kind: 'node', node: target });
              if (target.filePath) {
                void openFile(target.filePath, target.line);
              }
            }
          }}
        >
          <Background gap={18} size={1} color="#e2e8f0" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      {/* 底部选中模块详情条 */}
      {selectedTarget && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
          {selectedTarget.kind === 'group' ? (
            <>
              <div className="min-w-0">
                <span className="font-semibold text-slate-900">
                  大模块：{selectedTarget.group.label}
                </span>
                <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600">
                  含 {selectedTarget.group.children.length} 个子模块
                </span>
                {selectedTarget.group.summary && (
                  <p className="mt-0.5 text-slate-600">{selectedTarget.group.summary}</p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {selectedTarget.group.children.length > 0 && (
                  <button
                    type="button"
                    onClick={() => toggleGroup(selectedTarget.group.id)}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {expandedIds.has(selectedTarget.group.id) ? '收起子模块' : '展开子模块'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void sendPrompt(
                      `请用通俗清晰的方式拆解「${selectedTarget.group.label}」这个大模块：它为什么单独存在、内部子模块怎么协作、以及有哪些关键设计权衡？`,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 font-medium text-blue-700 hover:bg-blue-100"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  深入讲这个大模块
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="min-w-0">
                <span className="font-semibold text-slate-900">
                  子模块：{selectedTarget.node.label}
                </span>
                {selectedTarget.node.summary && (
                  <p className="mt-0.5 text-slate-600">{selectedTarget.node.summary}</p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {selectedTarget.node.filePath && (
                  <button
                    type="button"
                    onClick={() =>
                      void openFile(selectedTarget.node.filePath!, selectedTarget.node.line)
                    }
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
                      `请讲清楚子模块「${selectedTarget.node.label}」${
                        selectedTarget.node.filePath ? `（${selectedTarget.node.filePath}）` : ''
                      }负责什么任务、如何跟上下游配合？`,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  追问子模块
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export const ArchitectureGraphWidget: React.FC<{ data: ArchitectureGraphData }> = ({ data }) => (
  <ReactFlowProvider>
    <ArchitectureGraphInner data={data} />
  </ReactFlowProvider>
);
