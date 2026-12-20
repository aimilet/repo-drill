/**
 * 原生交互组件的 Zod 数据结构校验定义与解析入口。
 * 被 packages/server（流式围栏识别）与 packages/web（组件安全渲染与容错降级）共同引用。
 */

import { z } from 'zod';
import type { NativeWidgetKind, WidgetKind, WidgetMode } from './types.js';

/** 所有原生交互组件类型白名单 */
export const NATIVE_WIDGET_KINDS: readonly NativeWidgetKind[] = [
  'architecture-graph',
  'sequence-stepper',
  'code-walkthrough',
  'quiz',
  'chart',
  'mermaid',
  'interview-report',
] as const;

/** 自由沙箱 HTML 组件标识 */
export const SANDBOX_WIDGET_KIND = 'interactive-html' as const;

/** 根据 fenced block 语言标签解析对应的组件模式与类型 */
export function resolveWidgetFence(fenceLang: string): { mode: WidgetMode; kind: WidgetKind } | null {
  const normalized = fenceLang.trim().toLowerCase();
  if (normalized === 'mermaid') {
    return { mode: 'native', kind: 'mermaid' };
  }
  if (!normalized.startsWith('widget:')) {
    return null;
  }
  const kind = normalized.slice('widget:'.length).trim();
  if (kind === SANDBOX_WIDGET_KIND) {
    return { mode: 'sandbox', kind: SANDBOX_WIDGET_KIND };
  }
  if ((NATIVE_WIDGET_KINDS as readonly string[]).includes(kind)) {
    return { mode: 'native', kind: kind as NativeWidgetKind };
  }
  return null;
}

/** 架构图宏观大模块分组定义（用于分层展示与点击下钻子模块） */
export const ArchitectureGroupSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  summary: z.string().optional(),
  layer: z.number().int().nonnegative().optional(),
});

/** 架构/依赖关系图 Schema（同时兼容分层 groups+nodes 与传统平铺 nodes） */
export const ArchitectureGraphSchema = z
  .object({
    title: z.string().min(1).default('架构关系图'),
    description: z.string().optional(),
    groups: z.array(ArchitectureGroupSchema).optional(),
    nodes: z
      .array(
        z.object({
          id: z.string().min(1),
          label: z.string().min(1),
          group: z.string().optional(),
          parentId: z.string().optional(),
          layer: z.number().int().nonnegative().optional(),
          summary: z.string().optional(),
          filePath: z.string().optional(),
          line: z.number().int().positive().optional(),
        }),
      )
      .default([]),
    edges: z
      .array(
        z.object({
          source: z.string().min(1),
          target: z.string().min(1),
          label: z.string().optional(),
        }),
      )
      .default([]),
  })
  .refine((data) => data.nodes.length > 0 || (data.groups !== undefined && data.groups.length > 0), {
    message: '至少需要包含一个节点或大模块分组',
  });

/** 执行链路步进器 Schema */
export const SequenceStepperSchema = z.object({
  title: z.string().min(1).default('执行链路步进器'),
  description: z.string().optional(),
  steps: z
    .array(
      z.object({
        title: z.string().min(1),
        actor: z.string().min(1),
        description: z.string().min(1),
        filePath: z.string().optional(),
        line: z.number().int().positive().optional(),
        state: z.record(z.unknown()).optional(),
      }),
    )
    .min(1),
});

/** 多文件代码导读 Schema */
export const CodeWalkthroughSchema = z.object({
  title: z.string().min(1).default('核心代码导读'),
  description: z.string().optional(),
  items: z
    .array(
      z.object({
        title: z.string().min(1),
        filePath: z.string().min(1),
        startLine: z.number().int().positive().optional(),
        endLine: z.number().int().positive().optional(),
        language: z.string().optional(),
        snippet: z.string().min(1),
        explanation: z.string().min(1),
      }),
    )
    .min(1),
});

/** 概念自测与输出预测卡片 Schema */
export const QuizSchema = z.object({
  title: z.string().min(1).default('理解自测'),
  questions: z
    .array(
      z.object({
        id: z.string().min(1).optional(),
        prompt: z.string().min(1),
        codeSnippet: z.string().optional(),
        options: z.array(z.string().min(1)).min(2),
        answerIndex: z.number().int().nonnegative(),
        explanation: z.string().min(1),
        filePath: z.string().optional(),
        line: z.number().int().positive().optional(),
      }),
    )
    .min(1),
});

/** 交互式统计图表 Schema（基于 ECharts） */
export const ChartWidgetSchema = z.object({
  title: z.string().min(1).default('数据对比图表'),
  description: z.string().optional(),
  chartType: z.enum(['bar', 'line', 'pie', 'radar']).default('bar'),
  categories: z.array(z.string()).optional(),
  series: z
    .array(
      z.object({
        name: z.string().min(1),
        data: z.array(
          z.union([
            z.number(),
            z.object({
              name: z.string(),
              value: z.number(),
            }),
          ]),
        ),
      }),
    )
    .min(1),
});

/** 模拟面试复盘报告 Schema（综合评分、五维雷达、薄弱项回学与逐题复盘） */
export const InterviewReportSchema = z.object({
  title: z.string().min(1).default('模拟面试复盘报告'),
  overallScore: z.number().min(0).max(100),
  focusLabel: z.string().optional(),
  difficultyLabel: z.string().optional(),
  summary: z.string().min(1),
  dimensions: z
    .array(
      z.object({
        name: z.string().min(1),
        score: z.number().min(0).max(100),
        comment: z.string().optional(),
      }),
    )
    .min(3)
    .max(8),
  weakPoints: z
    .array(
      z.object({
        topic: z.string().min(1),
        reason: z.string().min(1),
        studyPrompt: z.string().min(1),
        filePath: z.string().optional(),
        line: z.number().int().positive().optional(),
      }),
    )
    .default([]),
  questions: z
    .array(
      z.object({
        index: z.number().int().positive().optional(),
        question: z.string().min(1),
        score: z.number().min(0).max(100),
        highlights: z.array(z.string()).default([]),
        gaps: z.array(z.string()).default([]),
        referenceAnswer: z.string().min(1),
        filePath: z.string().optional(),
        line: z.number().int().positive().optional(),
      }),
    )
    .min(1),
});

export type ArchitectureGraphData = z.infer<typeof ArchitectureGraphSchema>;
export type SequenceStepperData = z.infer<typeof SequenceStepperSchema>;
export type CodeWalkthroughData = z.infer<typeof CodeWalkthroughSchema>;
export type QuizData = z.infer<typeof QuizSchema>;
export type ChartWidgetData = z.infer<typeof ChartWidgetSchema>;
export type InterviewReportData = z.infer<typeof InterviewReportSchema>;

export type ParsedWidgetResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };

/**
 * 解析并校验指定原生组件的原始负载。
 * 解析失败时返回明确错误信息，供前端平滑降级展示原始代码。
 */
export function parseNativeWidgetPayload(
  kind: NativeWidgetKind,
  rawPayload: string,
): ParsedWidgetResult {
  if (kind === 'mermaid') {
    const trimmed = rawPayload.trim();
    if (!trimmed) {
      return { ok: false, error: 'Mermaid 图表内容为空' };
    }
    return { ok: true, data: { code: trimmed } };
  }

  let jsonValue: unknown;
  try {
    jsonValue = JSON.parse(rawPayload);
  } catch (err) {
    return {
      ok: false,
      error: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const schemaMap = {
    'architecture-graph': ArchitectureGraphSchema,
    'sequence-stepper': SequenceStepperSchema,
    'code-walkthrough': CodeWalkthroughSchema,
    quiz: QuizSchema,
    chart: ChartWidgetSchema,
    'interview-report': InterviewReportSchema,
  } as const;

  const parsed = schemaMap[kind].safeParse(jsonValue);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`).join('; '),
    };
  }
  return { ok: true, data: parsed.data };
}
