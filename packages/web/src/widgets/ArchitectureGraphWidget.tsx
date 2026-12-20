/**
 * 原生交互组件：分层架构与依赖关系图（基于 @xyflow/react）。
 * 支持「宏观大模块分层概览」与「点击任意大模块原地展开/下钻子模块」；
 * 通过四向自定义连接点按相对位置智能选口（同排走左右水平直连，跨层走上下连接），
 * 并结合宽松间距与高优先级标签层彻底消除中文连线文字被卡片遮挡的问题。
 */

import type { ArchitectureGraphData } from '@codelearn/shared';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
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

type LayerColors = (typeof LAYER_PALETTE)[number];
type ArchNodeItem = ArchitectureGraphData['nodes'][number];

interface MacroGroup {
  id: string;
  label: string;
  summary?: string;
  layer: number;
  children: ArchNodeItem[];
}

interface ArchGroupNodeData extends Record<string, unknown> {
  groupId: string;
  layerLabel: string;
  label: string;
  summary?: string;
  childCount: number;
  isExpanded: boolean;
  colors: LayerColors;
  onToggle: (groupId: string) => void;
}

interface ArchChildNodeData extends Record<string, unknown> {
  label: string;
  summary?: string;
  filePath?: string;
  line?: number;
  borderColor: string;
}

const SUBTLE_HANDLE_STYLE: React.CSSProperties = {
  width: 6,
  height: 6,
  background: '#94a3b8',
  border: '1.5px solid #ffffff',
  opacity: 0.75,
};

/** 公共四向连接点集合：每个方向同时提供 source/target，供智能选口按最短路径连接 */
const FourWayHandles: React.FC = () => (
  <>
    <Handle id="top-in" type="target" position={Position.Top} style={SUBTLE_HANDLE_STYLE} />
    <Handle id="top-out" type="source" position={Position.Top} style={{ ...SUBTLE_HANDLE_STYLE, opacity: 0 }} />
    <Handle id="bottom-out" type="source" position={Position.Bottom} style={SUBTLE_HANDLE_STYLE} />
    <Handle id="bottom-in" type="target" position={Position.Bottom} style={{ ...SUBTLE_HANDLE_STYLE, opacity: 0 }} />
    <Handle id="left-in" type="target" position={Position.Left} style={SUBTLE_HANDLE_STYLE} />
    <Handle id="left-out" type="source" position={Position.Left} style={{ ...SUBTLE_HANDLE_STYLE, opacity: 0 }} />
    <Handle id="right-out" type="source" position={Position.Right} style={SUBTLE_HANDLE_STYLE} />
    <Handle id="right-in" type="target" position={Position.Right} style={{ ...SUBTLE_HANDLE_STYLE, opacity: 0 }} />
  </>
);

/** 自定义宏观大模块容器节点 */
const ArchGroupNode: React.FC<NodeProps<Node<ArchGroupNodeData>>> = ({ data }) => (
  <div
    className="h-full w-full rounded-xl p-3 text-left transition-shadow"
    style={{
      background: data.isExpanded ? data.colors.bg : data.colors.headerBg,
      border: `1.5px solid ${data.colors.border}`,
      boxShadow: '0 2px 6px rgba(15, 23, 42, 0.06)',
    }}
  >
    <FourWayHandles />
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold text-white"
          style={{ background: data.colors.badge }}
        >
          {data.layerLabel}
        </span>
        <span className="truncate text-xs font-bold" style={{ color: data.colors.text }}>
          {data.label}
        </span>
      </div>
      {data.childCount > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            data.onToggle(data.groupId);
          }}
          className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-white/95 px-2 py-0.5 text-[10px] font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-white"
        >
          {data.isExpanded ? (
            <>
              <ChevronDown className="h-3 w-3" />
              收起
            </>
          ) : (
            <>
              <ChevronRight className="h-3 w-3" />
              展开 ({data.childCount})
            </>
          )}
        </button>
      )}
    </div>
    {data.summary && (
      <div className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-600">
        {data.summary}
      </div>
    )}
  </div>
);

/** 自定义子模块节点（带四向连接点，支持同排左右直连） */
const ArchChildNode: React.FC<NodeProps<Node<ArchChildNodeData>>> = ({ data }) => (
  <div
    className="flex h-full w-full flex-col justify-center rounded-lg bg-white px-3 py-2 text-left"
    style={{
      border: `1.2px solid ${data.borderColor}`,
      boxShadow: '0 1px 3px rgba(15, 23, 42, 0.06)',
    }}
  >
    <FourWayHandles />
    <div className="truncate text-xs font-semibold text-slate-800">{data.label}</div>
    {data.summary ? (
      <div className="mt-1 line-clamp-2 text-[10.5px] leading-snug text-slate-500">
        {data.summary}
      </div>
    ) : data.filePath ? (
      <div className="mt-1 truncate font-mono text-[10px] text-slate-500">
        {data.filePath}
        {data.line ? `:${data.line}` : ''}
      </div>
    ) : null}
  </div>
);

/** 固定引用避免 React Flow 每次重渲染重建节点 */
const NODE_TYPES = {
  archGroup: ArchGroupNode,
  archChild: ArchChildNode,
};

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

interface NodeGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  groupId: string;
  row?: number;
  col?: number;
}

/** 按起止节点的相对几何位置选择最短无绕圈连接点与线型 */
function pickEdgeHandles(
  src: NodeGeometry,
  tgt: NodeGeometry,
): { sourceHandle: string; targetHandle: string; edgeType: 'straight' | 'smoothstep' } {
  // 1. 同一大模块内且位于同一排的子模块：直接走左右水平连线，绝不绕圈遮挡标题
  if (
    src.groupId === tgt.groupId &&
    src.row !== undefined &&
    tgt.row !== undefined &&
    src.row === tgt.row &&
    src.col !== undefined &&
    tgt.col !== undefined
  ) {
    const adjacent = Math.abs(tgt.col - src.col) === 1;
    if (tgt.col > src.col) {
      return {
        sourceHandle: 'right-out',
        targetHandle: 'left-in',
        edgeType: adjacent ? 'straight' : 'smoothstep',
      };
    }
    return {
      sourceHandle: 'left-out',
      targetHandle: 'right-in',
      edgeType: adjacent ? 'straight' : 'smoothstep',
    };
  }

  // 2. 目标位于源下方：走下出 -> 上进
  if (tgt.y >= src.y + src.height - 8) {
    return { sourceHandle: 'bottom-out', targetHandle: 'top-in', edgeType: 'smoothstep' };
  }

  // 3. 目标位于源上方（反向回调/反馈流）：走上出 -> 下进
  if (src.y >= tgt.y + tgt.height - 8) {
    return { sourceHandle: 'top-out', targetHandle: 'bottom-in', edgeType: 'smoothstep' };
  }

  // 4. 同一水平层的两个并排大模块：走左右连线
  if (tgt.x >= src.x) {
    return { sourceHandle: 'right-out', targetHandle: 'left-in', edgeType: 'smoothstep' };
  }
  return { sourceHandle: 'left-out', targetHandle: 'right-in', edgeType: 'smoothstep' };
}

/** 截断过长连线标签，避免超出两卡片间距（完整文字保留在 edge.data.fullLabel 中） */
function formatEdgeLabel(labels: string[]): { shortLabel?: string; fullLabel?: string } {
  if (labels.length === 0) return {};
  const fullLabel = labels.join(' / ');
  const compact = labels.length === 1 ? labels[0] : `${labels[0]} +${labels.length - 1}`;
  const shortLabel = compact.length > 9 ? `${compact.slice(0, 8)}…` : compact;
  return { shortLabel, fullLabel };
}

/** 根据当前展开状态生成层次分明的 React Flow 节点与无遮挡连线 */
function buildHierarchicalFlow(
  data: ArchitectureGraphData,
  macroGroups: MacroGroup[],
  expandedIds: Set<string>,
  onToggleGroup: (groupId: string) => void,
): { nodes: Node[]; edges: Edge[] } {
  const flowNodes: Node[] = [];
  const geomMap = new Map<string, NodeGeometry>();
  const nodeToGroup = new Map<string, string>();
  for (const g of macroGroups) {
    for (const c of g.children) {
      nodeToGroup.set(c.id, g.id);
    }
  }

  const layerBuckets = new Map<number, MacroGroup[]>();
  for (const g of macroGroups) {
    const list = layerBuckets.get(g.layer) ?? [];
    list.push(g);
    layerBuckets.set(g.layer, list);
  }
  const sortedLayers = Array.from(layerBuckets.keys()).sort((a, b) => a - b);

  // 宽松间距：水平 104px 留白足够完整展示中文连线标签
  const CHILD_W = 200;
  const CHILD_H = 74;
  const CHILD_GAP_X = 104;
  const CHILD_GAP_Y = 48;
  const PAD_X = 24;
  const PAD_BOTTOM = 22;
  const GROUP_GAP_X = 104;
  const LAYER_GAP_Y = 76;

  let currentY = 24;

  sortedLayers.forEach((layerNum, layerIdx) => {
    const rowGroups = layerBuckets.get(layerNum)!;
    const colors = LAYER_PALETTE[layerIdx % LAYER_PALETTE.length];

    const measured = rowGroups.map((g) => {
      const headerH = g.summary ? (g.summary.length > 34 ? 78 : 66) : 48;
      const isExpanded = expandedIds.has(g.id) && g.children.length > 0;
      if (!isExpanded) {
        return {
          group: g,
          isExpanded: false,
          headerH,
          width: 300,
          height: g.summary ? 100 : 72,
          cols: 1,
        };
      }
      const cols = Math.min(3, Math.max(1, g.children.length));
      const rows = Math.ceil(g.children.length / cols);
      const width = Math.max(300, PAD_X * 2 + cols * CHILD_W + (cols - 1) * CHILD_GAP_X);
      const height = headerH + rows * CHILD_H + (rows - 1) * CHILD_GAP_Y + PAD_BOTTOM;
      return { group: g, isExpanded: true, headerH, width, height, cols };
    });

    const totalRowWidth =
      measured.reduce((sum, m) => sum + m.width, 0) + (measured.length - 1) * GROUP_GAP_X;
    let currentX = Math.max(24, (900 - totalRowWidth) / 2);
    let maxRowHeight = 0;

    for (const m of measured) {
      const { group, isExpanded, headerH, width, height, cols } = m;
      const groupNodeId = `group::${group.id}`;

      geomMap.set(groupNodeId, {
        x: currentX,
        y: currentY,
        width,
        height,
        groupId: group.id,
      });

      flowNodes.push({
        id: groupNodeId,
        type: 'archGroup',
        position: { x: currentX, y: currentY },
        style: { width, height, cursor: 'pointer' },
        data: {
          groupId: group.id,
          layerLabel: `L${layerIdx + 1}`,
          label: group.label,
          summary: group.summary,
          childCount: group.children.length,
          isExpanded,
          colors,
          onToggle: onToggleGroup,
        } satisfies ArchGroupNodeData,
      });

      if (isExpanded) {
        group.children.forEach((child, cIdx) => {
          const col = cIdx % cols;
          const row = Math.floor(cIdx / cols);
          const relX = PAD_X + col * (CHILD_W + CHILD_GAP_X);
          const relY = headerH + row * (CHILD_H + CHILD_GAP_Y);

          geomMap.set(child.id, {
            x: currentX + relX,
            y: currentY + relY,
            width: CHILD_W,
            height: CHILD_H,
            groupId: group.id,
            row,
            col,
          });

          flowNodes.push({
            id: child.id,
            type: 'archChild',
            parentId: groupNodeId,
            extent: 'parent',
            position: { x: relX, y: relY },
            style: { width: CHILD_W, height: CHILD_H, cursor: 'pointer' },
            data: {
              label: child.label,
              summary: child.summary,
              filePath: child.filePath,
              line: child.line,
              borderColor: colors.border,
            } satisfies ArchChildNodeData,
          });
        });
      }

      currentX += width + GROUP_GAP_X;
      maxRowHeight = Math.max(maxRowHeight, height);
    }

    currentY += maxRowHeight + LAYER_GAP_Y;
  });

  const resolveEndpoint = (rawId: string): string | null => {
    const groupMatch = macroGroups.find((g) => g.id === rawId);
    if (groupMatch) return `group::${groupMatch.id}`;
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
    const srcGeom = geomMap.get(eb.source);
    const tgtGeom = geomMap.get(eb.target);
    const handles =
      srcGeom && tgtGeom
        ? pickEdgeHandles(srcGeom, tgtGeom)
        : { sourceHandle: 'bottom-out', targetHandle: 'top-in', edgeType: 'smoothstep' as const };
    const { shortLabel, fullLabel } = formatEdgeLabel(Array.from(eb.labels));

    return {
      id: `e_${idx}_${eb.source}_${eb.target}`,
      source: eb.source,
      target: eb.target,
      sourceHandle: handles.sourceHandle,
      targetHandle: handles.targetHandle,
      type: handles.edgeType,
      // 抬高连线层级高于 parentId 子节点默认 1000，确保组内连线和文字永不被白卡遮挡
      zIndex: 1002,
      label: shortLabel,
      data: { fullLabel },
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: '#475569' },
      style: { stroke: '#64748b', strokeWidth: 1.6 },
      labelStyle: { fontSize: 11, fill: '#1e293b', fontWeight: 500 },
      labelBgStyle: {
        fill: '#ffffff',
        fillOpacity: 0.96,
        stroke: '#cbd5e1',
        strokeWidth: 0.8,
      },
      labelBgPadding: [6, 3] as [number, number],
      labelBgBorderRadius: 6,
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
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
    macroGroups.length === 1 && data.nodes.length <= 6
      ? new Set([macroGroups[0].id])
      : new Set<string>(),
  );
  const [selectedTarget, setSelectedTarget] = useState<
    | { kind: 'group'; group: MacroGroup }
    | { kind: 'node'; node: ArchNodeItem }
    | { kind: 'edge'; label: string }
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

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.16, duration: 220 });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [expandedIds, isFullscreen, fitView]);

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
            onClick={() => void fitView({ padding: 0.16, duration: 220 })}
            className="rounded-md border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100"
            title="复位自适应视角"
          >
            <Maximize className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div
        className={`arch-flow-canvas w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-50 ${
          isFullscreen ? 'min-h-0 flex-1' : 'h-[420px]'
        }`}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          fitView
          fitViewOptions={{ padding: 0.16 }}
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
          onEdgeClick={(_evt, edge) => {
            const full = (edge.data as { fullLabel?: string } | undefined)?.fullLabel;
            if (full) {
              setSelectedTarget({ kind: 'edge', label: full });
            }
          }}
        >
          <Background gap={18} size={1} color="#e2e8f0" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      {/* 底部选中大模块 / 子模块 / 连线详情条 */}
      {selectedTarget && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
          {selectedTarget.kind === 'edge' ? (
            <div className="text-slate-700">
              <span className="font-semibold text-slate-900">连线关系：</span>
              {selectedTarget.label}
            </div>
          ) : selectedTarget.kind === 'group' ? (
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
