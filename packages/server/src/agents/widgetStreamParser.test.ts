/**
 * 流式 Markdown 交互组件围栏解析器单元测试。
 * 验证任意分片切割、普通代码块嵌套、HTML 内反引号模板字符串与未闭合块收尾逻辑。
 */

import { describe, expect, it } from 'vitest';
import { WidgetStreamParser } from './widgetStreamParser.js';

interface RecordedWidget {
  id: string;
  mode: string;
  kind: string;
  payload: string;
  ended: boolean;
}

function runWithChunkSize(fullText: string, chunkSize: number) {
  let markdown = '';
  const widgets: RecordedWidget[] = [];
  const byId = new Map<string, RecordedWidget>();

  const parser = new WidgetStreamParser({
    onTextDelta(delta) {
      markdown += delta;
    },
    onWidgetStart(id, mode, kind) {
      const rec: RecordedWidget = { id, mode, kind, payload: '', ended: false };
      widgets.push(rec);
      byId.set(id, rec);
    },
    onWidgetDelta(id, chunk) {
      byId.get(id)!.payload += chunk;
    },
    onWidgetEnd(id) {
      byId.get(id)!.ended = true;
    },
  });

  for (let i = 0; i < fullText.length; i += chunkSize) {
    parser.feed(fullText.slice(i, i + chunkSize));
  }
  parser.finish();

  return { markdown, widgets };
}

describe('WidgetStreamParser', () => {
  const sample = [
    '先看整体架构：',
    '```widget:architecture-graph',
    '{"title":"架构","nodes":[{"id":"a","label":"A"}],"edges":[]}',
    '```',
    '普通代码示例保持原样：',
    '```ts',
    'const x = `hello ${1 + 1}`;',
    '```',
    '再来一个交互计算器：',
    '```widget:interactive-html',
    '<script>const msg = `inline backtick ${42}`; document.body.textContent = msg;</script>',
    '```',
    '结束说明。',
  ].join('\n');

  it('在 1 字符、5 字符与整段分片下都能得到完全一致的解析结果', () => {
    for (const chunkSize of [1, 5, 17, sample.length]) {
      const { markdown, widgets } = runWithChunkSize(sample, chunkSize);
      expect(widgets).toHaveLength(2);
      expect(widgets[0]).toMatchObject({
        mode: 'native',
        kind: 'architecture-graph',
        ended: true,
      });
      expect(widgets[0].payload.trim()).toBe('{"title":"架构","nodes":[{"id":"a","label":"A"}],"edges":[]}');
      expect(widgets[1]).toMatchObject({
        mode: 'sandbox',
        kind: 'interactive-html',
        ended: true,
      });
      expect(widgets[1].payload).toContain('inline backtick');

      // 普通 ts 代码块未被误判为 widget，且占位符顺序正确
      expect(markdown).toContain('```ts');
      expect(markdown).toContain(`[[WIDGET:${widgets[0].id}]]`);
      expect(markdown).toContain(`[[WIDGET:${widgets[1].id}]]`);
      expect(markdown.indexOf(`[[WIDGET:${widgets[0].id}]]`)).toBeLessThan(
        markdown.indexOf(`[[WIDGET:${widgets[1].id}]]`),
      );
    }
  });

  it('模型输出被提前截断未闭合围栏时，finish() 会正常收尾不丢内容', () => {
    const partial = '前文\n```mermaid\ngraph TD\nA-->B';
    const { widgets } = runWithChunkSize(partial, 4);
    expect(widgets).toHaveLength(1);
    expect(widgets[0].kind).toBe('mermaid');
    expect(widgets[0].payload).toContain('A-->B');
    expect(widgets[0].ended).toBe(true);
  });
});
