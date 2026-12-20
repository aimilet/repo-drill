/**
 * @codelearn/shared 交互组件协议与 Zod Schema 单元测试。
 */

import { describe, expect, it } from 'vitest';
import { parseNativeWidgetPayload, resolveWidgetFence } from './widgets.js';

describe('resolveWidgetFence', () => {
  it('能正确识别原生组件、Mermaid 与自由沙箱标签', () => {
    expect(resolveWidgetFence('mermaid')).toEqual({ mode: 'native', kind: 'mermaid' });
    expect(resolveWidgetFence('widget:architecture-graph')).toEqual({
      mode: 'native',
      kind: 'architecture-graph',
    });
    expect(resolveWidgetFence('widget:interview-report')).toEqual({
      mode: 'native',
      kind: 'interview-report',
    });
    expect(resolveWidgetFence('widget:interactive-html')).toEqual({
      mode: 'sandbox',
      kind: 'interactive-html',
    });
    expect(resolveWidgetFence('typescript')).toBeNull();
    expect(resolveWidgetFence('widget:unknown-kind')).toBeNull();
  });
});

describe('parseNativeWidgetPayload', () => {
  it('校验合法的 architecture-graph JSON（含分层 groups 与传统平铺结构）', () => {
    const flatRes = parseNativeWidgetPayload(
      'architecture-graph',
      JSON.stringify({
        title: '模块分层',
        nodes: [{ id: 'a', label: 'Entry', filePath: 'src/index.ts', line: 10 }],
        edges: [{ source: 'a', target: 'b', label: 'calls' }],
      }),
    );
    expect(flatRes.ok).toBe(true);

    const groupedRes = parseNativeWidgetPayload(
      'architecture-graph',
      JSON.stringify({
        title: '分层架构',
        groups: [
          { id: 'ui', label: '前端交互层', summary: '展示与交互', layer: 0 },
          { id: 'core', label: '核心服务层', summary: '编排与持久化', layer: 1 },
        ],
        nodes: [
          { id: 'chat', label: '对话画布', group: 'ui', filePath: 'src/ChatPanel.tsx' },
          { id: 'sse', label: 'SSE 推流', group: 'core', filePath: 'src/sse.ts' },
        ],
        edges: [{ source: 'chat', target: 'sse', label: 'SSE' }],
      }),
    );
    expect(groupedRes.ok).toBe(true);
  });

  it('校验合法的 sequence-stepper JSON', () => {
    const res = parseNativeWidgetPayload(
      'sequence-stepper',
      JSON.stringify({
        title: '启动流程',
        steps: [
          {
            title: '加载配置',
            actor: 'Config',
            description: '读取环境变量与本地配置',
            filePath: 'src/config.ts',
            line: 5,
            state: { port: 3721 },
          },
        ],
      }),
    );
    expect(res.ok).toBe(true);
  });

  it('校验合法的 interview-report JSON 并拒绝越界分数', () => {
    const valid = parseNativeWidgetPayload(
      'interview-report',
      JSON.stringify({
        title: '架构与技术选型复盘报告',
        overallScore: 84,
        summary: '整体架构思路清晰，但流式异常回收细节略弱。',
        dimensions: [
          { name: '需求理解', score: 88 },
          { name: '架构设计', score: 85 },
          { name: '技术选型', score: 86 },
          { name: '源码细节', score: 74 },
          { name: '表达清晰度', score: 84 },
        ],
        weakPoints: [
          {
            topic: 'SSE 断连回收',
            reason: '未说明 reply.raw close 与 writableEnded 的关系',
            studyPrompt: '请结合 routes/sse.ts 通俗讲解 SSE 断连回收机制',
            filePath: 'packages/server/src/routes/sse.ts',
            line: 20,
          },
        ],
        questions: [
          {
            index: 1,
            question: '为什么选用 sql.js 而不是原生 SQLite？',
            score: 88,
            highlights: ['准确指出了 WSL 环境免原生编译的优势'],
            gaps: ['未讨论并发写限制'],
            referenceAnswer: 'sql.js 零 C++ 编译依赖，适合单机工具，多人并发需迁移。',
            filePath: 'packages/server/src/db/database.ts',
            line: 12,
          },
        ],
      }),
    );
    expect(valid.ok).toBe(true);

    const outOfRange = parseNativeWidgetPayload(
      'interview-report',
      JSON.stringify({
        overallScore: 150,
        summary: '非法分数',
        dimensions: [
          { name: 'A', score: 80 },
          { name: 'B', score: 80 },
          { name: 'C', score: 80 },
        ],
        questions: [{ question: 'Q1', score: 80, referenceAnswer: 'A1' }],
      }),
    );
    expect(outOfRange.ok).toBe(false);
  });

  it('对非法 JSON 或缺失必填字段返回错误而非抛异常', () => {
    const badJson = parseNativeWidgetPayload('quiz', '{not-json');
    expect(badJson.ok).toBe(false);

    const missingNodes = parseNativeWidgetPayload('architecture-graph', JSON.stringify({ nodes: [] }));
    expect(missingNodes.ok).toBe(false);
  });
});
