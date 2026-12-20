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
    expect(resolveWidgetFence('widget:interactive-html')).toEqual({
      mode: 'sandbox',
      kind: 'interactive-html',
    });
    expect(resolveWidgetFence('typescript')).toBeNull();
    expect(resolveWidgetFence('widget:unknown-kind')).toBeNull();
  });
});

describe('parseNativeWidgetPayload', () => {
  it('校验合法的 architecture-graph JSON', () => {
    const res = parseNativeWidgetPayload(
      'architecture-graph',
      JSON.stringify({
        title: '模块分层',
        nodes: [{ id: 'a', label: 'Entry', filePath: 'src/index.ts', line: 10 }],
        edges: [{ source: 'a', target: 'b', label: 'calls' }],
      }),
    );
    expect(res.ok).toBe(true);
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

  it('对非法 JSON 或缺失必填字段返回错误而非抛异常', () => {
    const badJson = parseNativeWidgetPayload('quiz', '{not-json');
    expect(badJson.ok).toBe(false);

    const missingNodes = parseNativeWidgetPayload('architecture-graph', JSON.stringify({ nodes: [] }));
    expect(missingNodes.ok).toBe(false);
  });
});
