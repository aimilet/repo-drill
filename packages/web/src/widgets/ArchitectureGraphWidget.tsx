/**
 * 原生交互组件：分层架构与依赖关系图（基于 @xyflow/react）。
 * 采用「动态多连接点 + 分层走廊避障自定义边（CorridorEdge）+ 焦点聚光灯流动动画」方案：
 * 1. 同排跨列走组内底部走廊、跨多层走画布外侧走廊、相邻层多线走错位平行轨，杜绝线穿卡片与堆叠；
 * 2. 按对端坐标排序均匀分配多 Handle，消除单入口汇流粘连；
 * 3. 默认隐藏繁杂连线文字保持清爽，悬停/点击节点或连线时以蓝（上游）/绿（下游）流动动画聚焦呈现。
 */

import type { ArchitectureGraphData } from '@codelearn/shared';
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useUpdateNodeInternals,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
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
type HandleSide = 'top' | 'bottom' | 'left' | 'right';
type CorridorRouteKind =
  | 'adjacent_horizontal'
  | 'intra_row_skip'
  | 'cross_layer_skip'
  | 'vertical_corridor';

interface PortSpec {
  id: string;
  side: HandleSide;
  type: 'source' | 'target';
  percent: number;
}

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
  ports: PortSpec[];
  dimmed: boolean;
  highlighted: boolean;
  onToggle: (groupId: string) => void;
}

interface ArchChildNodeData extends Record<string, unknown> {
  label: string;
  summary?: string;
  filePath?: string;
  line?: number;
  borderColor: string;
  ports: PortSpec[];
  dimmed: boolean;
  highlighted: boolean;
}

interface CorridorEdgeData extends Record<string, unknown> {
  routeKind: CorridorRouteKind;
  corridorCoord?: number;
  labelOffsetRatio?: number;
  shortLabel?: string;
  fullLabel?: string;
  sourceLabel: string;
  targetLabel: string;
  highlightRole: 'none' | 'incoming' | 'outgoing' | 'selected' | 'dimmed';
  showLabel: boolean;
}

const SIDE_TO_POSITION: Record<HandleSide, Position> = {
  top: Position.Top,
  bottom: Position.Bottom,
  left: Position.Left,
  right: Position.Right,
};

/** 渲染动态均分的多连接点 Handle */
const DynamicPorts: React.FC<{ ports: PortSpec[] }> = ({ ports }) => (
  <>
    {ports.map((p) => {
      const posStyle: React.CSSProperties =
        p.side === 'top' || p.side === 'bottom'
          ? { left: `${p.percent}%` }
          : { top: `${p.percent}%` };
      return (
        <Handle
          key={p.id}
          id={p.id}
          type={p.type}
          position={SIDE_TO_POSITION[p.side]}
          style={{
            ...posStyle,
            width: 6,
            height: 6,
            background: '#94a3b8',
            border: '1.5px solid #ffffff',
            opacity: 0.85,
          }}
        />
      );
    })}
  </>
);

/** 自定义宏观大模块容器节点 */
const ArchGroupNode: React.FC<NodeProps<Node<ArchGroupNodeData>>> = ({ data }) => (
  <div
    className="h-full w-full rounded-xl p-3 text-left transition-all duration-150"
    style={{
      background: data.isExpanded ? data.colors.bg : data.colors.headerBg,
      border: `${data.highlighted ? 2 : 1.5}px solid ${data.highlighted ? data.colors.badge : data.colors.border}`,
      opacity: data.dimmed ? 0.32 : 1,
      boxShadow: data.highlighted
        ? '0 4px 14px rgba(37, 99, 235, 0.16)'
        : '0 2px 6px rgba(15, 23, 42, 0.05)',
    }}
  >
    <DynamicPorts ports={data.ports} />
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

/** 自定义子模块节点 */
const ArchChildNode: React.FC<NodeProps<Node<ArchChildNodeData>>> = ({ data }) => (
  <div
    className="flex h-full w-full flex-col justify-center rounded-lg bg-white px-3 py-2 text-left transition-all duration-150"
    style={{
      border: `${data.highlighted ? 2 : 1.2}px solid ${data.highlighted ? '#2563eb' : data.borderColor}`,
      opacity: data.dimmed ? 0.28 : 1,
      boxShadow: data.highlighted
        ? '0 4px 12px rgba(37, 99, 235, 0.18)'
        : '0 1px 3px rgba(15, 23, 42, 0.06)',
    }}
  >
    <DynamicPorts ports={data.ports} />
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

/** 将折线关键点拼接为圆角正交 SVG Path */
function buildRoundedOrthogonalPath(points: Array<[number, number]>, radius = 10): string {
  // 剔除相邻重合点避免零长度向量
  const clean: Array<[number, number]> = [];
  for (const pt of points) {
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.5) {
      clean.push(pt);
    }
  }
  if (clean.length === 0) return '';
  if (clean.length === 1) return `M ${clean[0][0]} ${clean[0][1]}`;
  if (clean.length === 2) {
    return `M ${clean[0][0]} ${clean[0][1]} L ${clean[1][0]} ${clean[1][1]}`;
  }

  let d = `M ${clean[0][0]} ${clean[0][1]}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const [x0, y0] = clean[i - 1];
    const [x1, y1] = clean[i];
    const [x2, y2] = clean[i + 1];

    const dx1 = x1 - x0;
    const dy1 = y1 - y0;
    const len1 = Math.hypot(dx1, dy1);
    const dx2 = x2 - x1;
    const dy2 = y2 - y1;
    const len2 = Math.hypot(dx2, dy2);

    const r = Math.min(radius, len1 / 2, len2 / 2);
    if (r < 1) {
      d += ` L ${x1} ${y1}`;
      continue;
    }

    const startX = x1 - (dx1 / len1) * r;
    const startY = y1 - (dy1 / len1) * r;
    const endX = x1 + (dx2 / len2) * r;
    const endY = y1 + (dy2 / len2) * r;
    d += ` L ${startX} ${startY} Q ${x1} ${y1} ${endX} ${endY}`;
  }
  const last = clean[clean.length - 1];
  d += ` L ${last[0]} ${last[1]}`;
  return d;
}

/** 走廊避障自定义边：支持圆角绕行路径、方向流动虚线动画与受控标签显隐 */
const CorridorEdge: React.FC<EdgeProps<Edge<CorridorEdgeData>>> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  markerEnd,
  data,
}) => {
  const routeKind = data?.routeKind ?? 'vertical_corridor';
  const corridorCoord = data?.corridorCoord;
  const labelRatio = data?.labelOffsetRatio ?? 0.5;
  const role = data?.highlightRole ?? 'none';

  let points: Array<[number, number]>;
  let labelX = (sourceX + targetX) / 2;
  let labelY = (sourceY + targetY) / 2;

  if (routeKind === 'adjacent_horizontal') {
    const midX = (sourceX + targetX) / 2;
    points =
      Math.abs(sourceY - targetY) < 2
        ? [
            [sourceX, sourceY],
            [targetX, targetY],
          ]
        : [
            [sourceX, sourceY],
            [midX, sourceY],
            [midX, targetY],
            [targetX, targetY],
          ];
    labelX = midX;
    labelY = (sourceY + targetY) / 2;
  } else if (routeKind === 'intra_row_skip') {
    const y = corridorCoord ?? Math.max(sourceY, targetY) + 26;
    points = [
      [sourceX, sourceY],
      [sourceX, y],
      [targetX, y],
      [targetX, targetY],
    ];
    labelX = sourceX + (targetX - sourceX) * labelRatio;
    labelY = y;
  } else if (routeKind === 'cross_layer_skip') {
    const x = corridorCoord ?? Math.max(sourceX, targetX) + 56;
    points = [
      [sourceX, sourceY],
      [x, sourceY],
      [x, targetY],
      [targetX, targetY],
    ];
    labelX = x;
    labelY = sourceY + (targetY - sourceY) * labelRatio;
  } else {
    const y = corridorCoord ?? (sourceY + targetY) / 2;
    points = [
      [sourceX, sourceY],
      [sourceX, y],
      [targetX, y],
      [targetX, targetY],
    ];
    labelX = sourceX + (targetX - sourceX) * labelRatio;
    labelY = y;
  }

  const edgePath = buildRoundedOrthogonalPath(points, 10);

  const isHighlighted = role === 'incoming' || role === 'outgoing' || role === 'selected';
  const strokeColor =
    role === 'incoming'
      ? '#2563eb'
      : role === 'outgoing'
        ? '#059669'
        : role === 'selected'
          ? '#4f46e5'
          : '#94a3b8';

  const strokeWidth = isHighlighted ? 2.4 : 1.4;
  const opacity = role === 'dimmed' ? 0.14 : isHighlighted ? 1 : 0.72;

  const badgeTone =
    role === 'incoming'
      ? 'border-blue-300 bg-blue-50 text-blue-800 shadow-sm'
      : role === 'outgoing'
        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 shadow-sm'
        : role === 'selected'
          ? 'border-indigo-300 bg-indigo-50 text-indigo-800 shadow-sm'
          : 'border-slate-200 bg-white/95 text-slate-700';

  const displayLabel = isHighlighted ? data?.fullLabel : data?.shortLabel;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        interactionWidth={18}
        className={isHighlighted ? 'arch-edge-animated' : undefined}
        style={{
          stroke: strokeColor,
          strokeWidth,
          opacity,
          transition: 'opacity 150ms ease, stroke 150ms ease, stroke-width 150ms ease',
        }}
      />
      {data?.showLabel && displayLabel && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'all',
              zIndex: isHighlighted ? 1020 : 1005,
              opacity: role === 'dimmed' ? 0.12 : 1,
            }}
            className={`nodrag nopan max-w-[190px] truncate rounded-full border px-2 py-0.5 text-[11px] font-medium transition-opacity duration-150 ${badgeTone}`}
            title={data.fullLabel}
          >
            {displayLabel}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
};

const NODE_TYPES = {
  archGroup: ArchGroupNode,
  archChild: ArchChildNode,
};

const EDGE_TYPES = {
  corridor: CorridorEdge,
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
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  groupId: string;
  layerIdx: number;
  row?: number;
  col?: number;
}

interface PlannedEdge {
  id: string;
  source: string;
  target: string;
  srcSide: HandleSide;
  tgtSide: HandleSide;
  routeKind: CorridorRouteKind;
  corridorCoord?: number;
  labelOffsetRatio?: number;
  shortLabel?: string;
  fullLabel?: string;
  sourceLabel: string;
  targetLabel: string;
  sourceHandle?: string;
  targetHandle?: string;
}

function formatEdgeLabels(labels: string[]): { shortLabel?: string; fullLabel?: string } {
  if (labels.length === 0) return {};
  const fullLabel = labels.join(' / ');
  const compact = labels.length === 1 ? labels[0] : `${labels[0]} +${labels.length - 1}`;
  const shortLabel = compact.length > 9 ? `${compact.slice(0, 8)}…` : compact;
  return { shortLabel, fullLabel };
}

/** 计算分层节点位置、走廊避障路径与动态均分多端口 */
function buildLayoutGraph(
  data: ArchitectureGraphData,
  macroGroups: MacroGroup[],
  expandedIds: Set<string>,
  onToggleGroup: (groupId: string) => void,
  focusNodeId: string | null,
  focusEdgeId: string | null,
  showAllLabels: boolean,
): { nodes: Node[]; edges: Edge[] } {
  const nodeToGroup = new Map<string, string>();
  const childPosInGroup = new Map<string, { row: number; col: number }>();

  for (const g of macroGroups) {
    const cols = Math.min(3, Math.max(1, g.children.length));
    g.children.forEach((c, idx) => {
      nodeToGroup.set(c.id, g.id);
      childPosInGroup.set(c.id, { row: Math.floor(idx / cols), col: idx % cols });
    });
  }

  // 预统计每个展开大模块内部的同排跨列边数量，以便在底部预留专属走廊高度
  const intraSkipCountByGroup = new Map<string, number>();
  for (const e of data.edges) {
    const gSrc = nodeToGroup.get(e.source);
    const gTgt = nodeToGroup.get(e.target);
    if (gSrc && gSrc === gTgt && expandedIds.has(gSrc)) {
      const p1 = childPosInGroup.get(e.source);
      const p2 = childPosInGroup.get(e.target);
      if (p1 && p2 && p1.row === p2.row && Math.abs(p1.col - p2.col) > 1) {
        intraSkipCountByGroup.set(gSrc, (intraSkipCountByGroup.get(gSrc) ?? 0) + 1);
      }
    }
  }

  const layerBuckets = new Map<number, MacroGroup[]>();
  for (const g of macroGroups) {
    const list = layerBuckets.get(g.layer) ?? [];
    list.push(g);
    layerBuckets.set(g.layer, list);
  }
  const sortedLayers = Array.from(layerBuckets.keys()).sort((a, b) => a - b);

  const CHILD_W = 204;
  const CHILD_H = 74;
  const CHILD_GAP_X = 96;
  const CHILD_GAP_Y = 52;
  const PAD_X = 26;
  const GROUP_GAP_X = 96;
  const LAYER_GAP_Y = 92;

  const geomMap = new Map<string, NodeGeometry>();
  const groupDrafts: Array<{
    groupNodeId: string;
    group: MacroGroup;
    layerIdx: number;
    colors: LayerColors;
    x: number;
    y: number;
    width: number;
    height: number;
    isExpanded: boolean;
  }> = [];
  const childDrafts: Array<{
    child: ArchNodeItem;
    groupNodeId: string;
    relX: number;
    relY: number;
    colors: LayerColors;
  }> = [];

  let currentY = 30;
  let canvasMinX = Number.POSITIVE_INFINITY;
  let canvasMaxX = Number.NEGATIVE_INFINITY;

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
          width: 306,
          height: g.summary ? 100 : 72,
          cols: 1,
        };
      }
      const cols = Math.min(3, Math.max(1, g.children.length));
      const rows = Math.ceil(g.children.length / cols);
      const skipCount = intraSkipCountByGroup.get(g.id) ?? 0;
      const padBottom = skipCount > 0 ? 28 + skipCount * 20 : 22;
      const width = Math.max(306, PAD_X * 2 + cols * CHILD_W + (cols - 1) * CHILD_GAP_X);
      const height = headerH + rows * CHILD_H + (rows - 1) * CHILD_GAP_Y + padBottom;
      return { group: g, isExpanded: true, headerH, width, height, cols };
    });

    const totalRowWidth =
      measured.reduce((sum, m) => sum + m.width, 0) + (measured.length - 1) * GROUP_GAP_X;
    let currentX = Math.max(80, (960 - totalRowWidth) / 2);
    let maxRowHeight = 0;

    for (const m of measured) {
      const { group, isExpanded, headerH, width, height, cols } = m;
      const groupNodeId = `group::${group.id}`;

      canvasMinX = Math.min(canvasMinX, currentX);
      canvasMaxX = Math.max(canvasMaxX, currentX + width);

      geomMap.set(groupNodeId, {
        id: groupNodeId,
        label: group.label,
        x: currentX,
        y: currentY,
        width,
        height,
        centerX: currentX + width / 2,
        centerY: currentY + height / 2,
        groupId: group.id,
        layerIdx,
      });

      groupDrafts.push({
        groupNodeId,
        group,
        layerIdx,
        colors,
        x: currentX,
        y: currentY,
        width,
        height,
        isExpanded,
      });

      if (isExpanded) {
        group.children.forEach((child, cIdx) => {
          const col = cIdx % cols;
          const row = Math.floor(cIdx / cols);
          const relX = PAD_X + col * (CHILD_W + CHILD_GAP_X);
          const relY = headerH + row * (CHILD_H + CHILD_GAP_Y);
          const absX = currentX + relX;
          const absY = currentY + relY;

          geomMap.set(child.id, {
            id: child.id,
            label: child.label,
            x: absX,
            y: absY,
            width: CHILD_W,
            height: CHILD_H,
            centerX: absX + CHILD_W / 2,
            centerY: absY + CHILD_H / 2,
            groupId: group.id,
            layerIdx,
            row,
            col,
          });

          childDrafts.push({ child, groupNodeId, relX, relY, colors });
        });
      }

      currentX += width + GROUP_GAP_X;
      maxRowHeight = Math.max(maxRowHeight, height);
    }

    currentY += maxRowHeight + LAYER_GAP_Y;
  });

  if (!Number.isFinite(canvasMinX)) {
    canvasMinX = 80;
    canvasMaxX = 960;
  }
  const canvasCenterX = (canvasMinX + canvasMaxX) / 2;

  // 解析可见边并去重聚合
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

  // 为每条边规划走廊路径与连接边方向
  const plannedEdges: PlannedEdge[] = [];
  let leftOuterLane = 0;
  let rightOuterLane = 0;
  const intraSkipLaneByGroup = new Map<string, number>();
  const verticalGapBuckets = new Map<string, PlannedEdge[]>();

  let edgeIdx = 0;
  for (const eb of edgeBuckets.values()) {
    const src = geomMap.get(eb.source);
    const tgt = geomMap.get(eb.target);
    if (!src || !tgt) continue;

    const { shortLabel, fullLabel } = formatEdgeLabels(Array.from(eb.labels));
    const id = `e_${edgeIdx++}_${eb.source}_${eb.target}`;

    // 情况 1：同组同排子模块
    if (
      src.groupId === tgt.groupId &&
      src.row !== undefined &&
      tgt.row !== undefined &&
      src.row === tgt.row &&
      src.col !== undefined &&
      tgt.col !== undefined
    ) {
      if (Math.abs(tgt.col - src.col) === 1) {
        plannedEdges.push({
          id,
          source: eb.source,
          target: eb.target,
          srcSide: tgt.col > src.col ? 'right' : 'left',
          tgtSide: tgt.col > src.col ? 'left' : 'right',
          routeKind: 'adjacent_horizontal',
          shortLabel,
          fullLabel,
          sourceLabel: src.label,
          targetLabel: tgt.label,
        });
      } else {
        // 跨列（如 Col 0 -> Col 2）：绕行组内底部走廊，避开中间卡片
        const lane = intraSkipLaneByGroup.get(src.groupId) ?? 0;
        intraSkipLaneByGroup.set(src.groupId, lane + 1);
        const corridorY = src.y + src.height + 18 + lane * 20;
        plannedEdges.push({
          id,
          source: eb.source,
          target: eb.target,
          srcSide: 'bottom',
          tgtSide: 'bottom',
          routeKind: 'intra_row_skip',
          corridorCoord: corridorY,
          labelOffsetRatio: 0.5,
          shortLabel,
          fullLabel,
          sourceLabel: src.label,
          targetLabel: tgt.label,
        });
      }
      continue;
    }

    // 情况 2：跨多层跳级（如 L2 -> L4 跳过中间的 L3）：走画布左/右外侧走廊轨道绕过中间层
    if (Math.abs(tgt.layerIdx - src.layerIdx) > 1) {
      const avgX = (src.centerX + tgt.centerX) / 2;
      const useRight = avgX >= canvasCenterX;
      const side: HandleSide = useRight ? 'right' : 'left';
      const outerX = useRight
        ? canvasMaxX + 46 + rightOuterLane++ * 26
        : canvasMinX - 46 - leftOuterLane++ * 26;
      plannedEdges.push({
        id,
        source: eb.source,
        target: eb.target,
        srcSide: side,
        tgtSide: side,
        routeKind: 'cross_layer_skip',
        corridorCoord: outerX,
        labelOffsetRatio: 0.5,
        shortLabel,
        fullLabel,
        sourceLabel: src.label,
        targetLabel: tgt.label,
      });
      continue;
    }

    // 情况 3：同层并排大模块
    if (src.layerIdx === tgt.layerIdx && src.groupId !== tgt.groupId) {
      const right = tgt.centerX >= src.centerX;
      plannedEdges.push({
        id,
        source: eb.source,
        target: eb.target,
        srcSide: right ? 'right' : 'left',
        tgtSide: right ? 'left' : 'right',
        routeKind: 'adjacent_horizontal',
        shortLabel,
        fullLabel,
        sourceLabel: src.label,
        targetLabel: tgt.label,
      });
      continue;
    }

    // 情况 4：相邻层或同组上下排垂直连线
    const goingDown = tgt.centerY >= src.centerY;
    const edgePlan: PlannedEdge = {
      id,
      source: eb.source,
      target: eb.target,
      srcSide: goingDown ? 'bottom' : 'top',
      tgtSide: goingDown ? 'top' : 'bottom',
      routeKind: 'vertical_corridor',
      shortLabel,
      fullLabel,
      sourceLabel: src.label,
      targetLabel: tgt.label,
    };
    plannedEdges.push(edgePlan);

    const gapKey = goingDown
      ? `${src.layerIdx}->${tgt.layerIdx}:${src.groupId === tgt.groupId ? src.groupId : 'cross'}`
      : `${tgt.layerIdx}->${src.layerIdx}:${src.groupId === tgt.groupId ? src.groupId : 'cross'}`;
    const bucket = verticalGapBuckets.get(gapKey) ?? [];
    bucket.push(edgePlan);
    verticalGapBuckets.set(gapKey, bucket);
  }

  // 为落入同一水平走廊间隙的多条垂直边分配错开 Y 轨道与错开标签横向位置
  for (const bucket of verticalGapBuckets.values()) {
    bucket.sort((a, b) => {
      const ax = geomMap.get(a.source)!.centerX;
      const bx = geomMap.get(b.source)!.centerX;
      return ax - bx;
    });
    const count = bucket.length;
    bucket.forEach((plan, idx) => {
      const src = geomMap.get(plan.source)!;
      const tgt = geomMap.get(plan.target)!;
      const goingDown = plan.srcSide === 'bottom';
      const yTop = goingDown ? src.y + src.height : tgt.y + tgt.height;
      const yBottom = goingDown ? tgt.y : src.y;
      const span = Math.max(24, yBottom - yTop);
      const frac = count === 1 ? 0.5 : 0.24 + (0.52 * idx) / (count - 1);
      plan.corridorCoord = yTop + span * frac;
      plan.labelOffsetRatio = count === 1 ? 0.5 : 0.35 + (0.3 * (idx % 3)) / 2;
    });
  }

  // 动态为每个节点的每个边收集连接端并按对端坐标排序均分端口百分比
  type PortRef = {
    plan: PlannedEdge;
    isSource: boolean;
    oppositeCoord: number;
  };
  const portBuckets = new Map<string, PortRef[]>();

  const registerPortRef = (
    nodeId: string,
    side: HandleSide,
    plan: PlannedEdge,
    isSource: boolean,
    oppositeGeom: NodeGeometry,
  ) => {
    const key = `${nodeId}::${side}`;
    const list = portBuckets.get(key) ?? [];
    const oppositeCoord =
      side === 'top' || side === 'bottom' ? oppositeGeom.centerX : oppositeGeom.centerY;
    list.push({ plan, isSource, oppositeCoord });
    portBuckets.set(key, list);
  };

  for (const plan of plannedEdges) {
    const srcGeom = geomMap.get(plan.source)!;
    const tgtGeom = geomMap.get(plan.target)!;
    registerPortRef(plan.source, plan.srcSide, plan, true, tgtGeom);
    registerPortRef(plan.target, plan.tgtSide, plan, false, srcGeom);
  }

  const portsByNode = new Map<string, PortSpec[]>();
  for (const [key, refs] of portBuckets.entries()) {
    const [nodeId, side] = key.split('::') as [string, HandleSide];
    refs.sort((a, b) => a.oppositeCoord - b.oppositeCoord);
    const n = refs.length;
    const nodePorts = portsByNode.get(nodeId) ?? [];

    refs.forEach((ref, idx) => {
      const percent = n === 1 ? 50 : Number((18 + (64 * idx) / (n - 1)).toFixed(1));
      const handleId = `${side}-${ref.isSource ? 's' : 't'}-${idx}`;
      nodePorts.push({
        id: handleId,
        side,
        type: ref.isSource ? 'source' : 'target',
        percent,
      });
      if (ref.isSource) {
        ref.plan.sourceHandle = handleId;
      } else {
        ref.plan.targetHandle = handleId;
      }
    });

    portsByNode.set(nodeId, nodePorts);
  }

  // 计算焦点聚光灯状态：哪些节点/边处于高亮，哪些淡化
  const activeNeighborNodes = new Set<string>();
  const focusedEdgeObj = focusEdgeId ? plannedEdges.find((p) => p.id === focusEdgeId) ?? null : null;

  if (focusNodeId) {
    activeNeighborNodes.add(focusNodeId);
    for (const p of plannedEdges) {
      if (p.source === focusNodeId) activeNeighborNodes.add(p.target);
      if (p.target === focusNodeId) activeNeighborNodes.add(p.source);
    }
  } else if (focusedEdgeObj) {
    activeNeighborNodes.add(focusedEdgeObj.source);
    activeNeighborNodes.add(focusedEdgeObj.target);
  }

  const hasFocus = focusNodeId !== null || focusedEdgeObj !== null;

  // 若某个展开大模块内有子模块被聚焦，其所属大模块容器不能被淡化
  const activeGroups = new Set<string>();
  for (const nid of activeNeighborNodes) {
    if (nid.startsWith('group::')) {
      activeGroups.add(nid);
    } else {
      const g = nodeToGroup.get(nid);
      if (g) activeGroups.add(`group::${g}`);
    }
  }

  const flowNodes: Node[] = [];
  for (const gd of groupDrafts) {
    const highlighted = focusNodeId === gd.groupNodeId || activeNeighborNodes.has(gd.groupNodeId);
    const dimmed = hasFocus && !highlighted && !activeGroups.has(gd.groupNodeId);
    flowNodes.push({
      id: gd.groupNodeId,
      type: 'archGroup',
      position: { x: gd.x, y: gd.y },
      style: { width: gd.width, height: gd.height, cursor: 'pointer' },
      data: {
        groupId: gd.group.id,
        layerLabel: `L${gd.layerIdx + 1}`,
        label: gd.group.label,
        summary: gd.group.summary,
        childCount: gd.group.children.length,
        isExpanded: gd.isExpanded,
        colors: gd.colors,
        ports: portsByNode.get(gd.groupNodeId) ?? [],
        dimmed,
        highlighted: focusNodeId === gd.groupNodeId,
        onToggle: onToggleGroup,
      } satisfies ArchGroupNodeData,
    });
  }

  for (const cd of childDrafts) {
    const highlighted = activeNeighborNodes.has(cd.child.id);
    const dimmed = hasFocus && !highlighted;
    flowNodes.push({
      id: cd.child.id,
      type: 'archChild',
      parentId: cd.groupNodeId,
      extent: 'parent',
      position: { x: cd.relX, y: cd.relY },
      style: { width: CHILD_W, height: CHILD_H, cursor: 'pointer' },
      data: {
        label: cd.child.label,
        summary: cd.child.summary,
        filePath: cd.child.filePath,
        line: cd.child.line,
        borderColor: cd.colors.border,
        ports: portsByNode.get(cd.child.id) ?? [],
        dimmed,
        highlighted: focusNodeId === cd.child.id || highlighted,
      } satisfies ArchChildNodeData,
    });
  }

  const flowEdges: Edge[] = plannedEdges.map((plan) => {
    let highlightRole: CorridorEdgeData['highlightRole'] = 'none';
    if (focusNodeId) {
      if (plan.target === focusNodeId) highlightRole = 'incoming';
      else if (plan.source === focusNodeId) highlightRole = 'outgoing';
      else highlightRole = 'dimmed';
    } else if (focusedEdgeObj) {
      highlightRole = plan.id === focusedEdgeObj.id ? 'selected' : 'dimmed';
    }

    const isHighlighted =
      highlightRole === 'incoming' || highlightRole === 'outgoing' || highlightRole === 'selected';
    const markerColor =
      highlightRole === 'incoming'
        ? '#2563eb'
        : highlightRole === 'outgoing'
          ? '#059669'
          : highlightRole === 'selected'
            ? '#4f46e5'
            : '#94a3b8';

    return {
      id: plan.id,
      source: plan.source,
      target: plan.target,
      sourceHandle: plan.sourceHandle,
      targetHandle: plan.targetHandle,
      type: 'corridor',
      zIndex: isHighlighted ? 1015 : 1002,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 15,
        height: 15,
        color: markerColor,
      },
      data: {
        routeKind: plan.routeKind,
        corridorCoord: plan.corridorCoord,
        labelOffsetRatio: plan.labelOffsetRatio,
        shortLabel: plan.shortLabel,
        fullLabel: plan.fullLabel,
        sourceLabel: plan.sourceLabel,
        targetLabel: plan.targetLabel,
        highlightRole,
        // 默认仅高亮时显示标签，开启「标签全显」时所有边显示胶囊文字
        showLabel: showAllLabels || isHighlighted,
      } satisfies CorridorEdgeData,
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
  const updateNodeInternals = useUpdateNodeInternals();

  const macroGroups = useMemo(() => normalizeMacroGroups(data), [data]);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
    macroGroups.length === 1 && data.nodes.length <= 6
      ? new Set([macroGroups[0].id])
      : new Set<string>(),
  );
  const [showAllLabels, setShowAllLabels] = useState(false);

  // 悬停即时预览 + 点击锁定焦点（点空白画布释放锁定）
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [lockedNodeId, setLockedNodeId] = useState<string | null>(null);
  const [lockedEdgeId, setLockedEdgeId] = useState<string | null>(null);

  const [selectedTarget, setSelectedTarget] = useState<
    | { kind: 'group'; group: MacroGroup }
    | { kind: 'node'; node: ArchNodeItem }
    | { kind: 'edge'; sourceLabel: string; targetLabel: string; label: string }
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
  const collapseAll = () => {
    setExpandedIds(new Set());
    setLockedNodeId(null);
    setLockedEdgeId(null);
  };

  const effectiveFocusNodeId = hoveredNodeId ?? lockedNodeId;
  const effectiveFocusEdgeId = effectiveFocusNodeId ? null : hoveredEdgeId ?? lockedEdgeId;

  const { nodes, edges } = useMemo(
    () =>
      buildLayoutGraph(
        data,
        macroGroups,
        expandedIds,
        toggleGroup,
        effectiveFocusNodeId,
        effectiveFocusEdgeId,
        showAllLabels,
      ),
    [data, macroGroups, expandedIds, effectiveFocusNodeId, effectiveFocusEdgeId, showAllLabels],
  );

  // 展开/收起导致节点动态端口数量变化时，主动通知 React Flow 重测全部节点 Handle 坐标并复位视角
  useEffect(() => {
    const ids = nodes.map((n) => n.id);
    if (ids.length > 0) {
      updateNodeInternals(ids);
    }
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.16, duration: 220 });
    }, 40);
    return () => window.clearTimeout(timer);
    // 仅在展开集合、全屏态或数据切换时刷新锚点与视角，避免悬停高亮触发抖动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedIds, isFullscreen, data, updateNodeInternals, fitView]);

  const allExpanded = macroGroups.length > 0 && expandedIds.size === macroGroups.length;

  return (
    <div className={isFullscreen ? 'flex min-h-0 flex-1 flex-col gap-2.5' : 'space-y-2.5'}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
          <span>悬停或点击任意模块/连线可聚焦追踪流向：</span>
          <span className="inline-flex items-center gap-1 font-medium text-blue-700">
            <span className="inline-block h-2 w-2 rounded-full bg-blue-600" />
            上游输入
          </span>
          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-600" />
            下游输出
          </span>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1 text-[11px]">
          <button
            type="button"
            onClick={() => setShowAllLabels((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
              showAllLabels
                ? 'bg-blue-600 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
            }`}
            title="切换默认仅聚焦显示标签还是全部显示标签"
          >
            {showAllLabels ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            {showAllLabels ? '标签：全显' : '标签：聚焦显示'}
          </button>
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
          isFullscreen ? 'min-h-0 flex-1' : 'h-[440px]'
        }`}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          fitView
          fitViewOptions={{ padding: 0.16 }}
          onPaneClick={() => {
            setLockedNodeId(null);
            setLockedEdgeId(null);
          }}
          onNodeMouseEnter={(_evt, node) => setHoveredNodeId(node.id)}
          onNodeMouseLeave={() => setHoveredNodeId(null)}
          onEdgeMouseEnter={(_evt, edge) => setHoveredEdgeId(edge.id)}
          onEdgeMouseLeave={() => setHoveredEdgeId(null)}
          onNodeDoubleClick={(_evt, flowNode) => {
            if (flowNode.id.startsWith('group::')) {
              toggleGroup(flowNode.id.slice('group::'.length));
            }
          }}
          onNodeClick={(_evt, flowNode) => {
            setLockedEdgeId(null);
            setLockedNodeId((prev) => (prev === flowNode.id ? null : flowNode.id));

            if (flowNode.id.startsWith('group::')) {
              const gid = flowNode.id.slice('group::'.length);
              const g = macroGroups.find((item) => item.id === gid);
              if (g) {
                setSelectedTarget({ kind: 'group', group: g });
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
            setLockedNodeId(null);
            setLockedEdgeId((prev) => (prev === edge.id ? null : edge.id));
            const ed = edge.data as CorridorEdgeData | undefined;
            if (ed) {
              setSelectedTarget({
                kind: 'edge',
                sourceLabel: ed.sourceLabel,
                targetLabel: ed.targetLabel,
                label: ed.fullLabel || '直接依赖',
              });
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
            <div className="flex flex-wrap items-center gap-1.5 text-slate-700">
              <span className="rounded bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-800">
                {selectedTarget.sourceLabel}
              </span>
              <span className="font-mono text-slate-400">──[{selectedTarget.label}]──&gt;</span>
              <span className="rounded bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">
                {selectedTarget.targetLabel}
              </span>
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
