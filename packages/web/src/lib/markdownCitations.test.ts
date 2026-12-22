/**
 * 对话 Markdown 源码引用解析与渲染单元测试。
 * 覆盖 Markdown 源码链接去嵌套、起止行号补全、行内短名识别、外链隔离与代码块免误伤。
 */

import { describe, expect, it } from 'vitest';
import { parseFileCitation, renderCitationHtml, splitPathAndLineRange } from './markdownCitations';

describe('markdownCitations 源码引用解析与渲染', () => {
  it('正确解析多种路径与行号格式，并过滤非文件代码片段', () => {
    expect(
      parseFileCitation('src/main/resources/static/assets/protocol.js#L12-L35', {
        fromLinkHref: true,
      }),
    ).toEqual({
      filePath: 'src/main/resources/static/assets/protocol.js',
      startLine: 12,
      endLine: 35,
    });

    expect(parseFileCitation('protocol.js:12-35')).toEqual({
      filePath: 'protocol.js',
      startLine: 12,
      endLine: 35,
    });

    expect(parseFileCitation('api.js')).toEqual({
      filePath: 'api.js',
      startLine: undefined,
      endLine: undefined,
    });

    expect(parseFileCitation('static/assets/app.js')).toEqual({
      filePath: 'static/assets/app.js',
      startLine: undefined,
      endLine: undefined,
    });

    expect(splitPathAndLineRange('src/index.ts:42-88')).toEqual({
      pathPart: 'src/index.ts',
      startLine: 42,
      endLine: 88,
    });

    // 不应将常见对象属性、版本号、IP 或外链误判为源码文件
    expect(parseFileCitation('console.log')).toBeNull();
    expect(parseFileCitation('process.env')).toBeNull();
    expect(parseFileCitation('window.learnBridge')).toBeNull();
    expect(parseFileCitation('v1.2.3')).toBeNull();
    expect(parseFileCitation('127.0.0.1')).toBeNull();
    expect(parseFileCitation('https://example.com/app.js')).toBeNull();
    expect(parseFileCitation('javascript:alert(1)', { fromLinkHref: true })).toBeNull();
  });

  it('将 Markdown 源码链接直接渲染为单层跳转按钮，不嵌套 <a> 且从文案补全结束行号', () => {
    const md =
      '解析器见 [`protocol.js:12-35`](src/main/resources/static/assets/protocol.js#L12) 与 [`ChatController.java:29`](src/main/java/com/fancy/taxiagent/controller/ChatController.java#L29)。';
    const html = renderCitationHtml(md);

    expect(html).not.toContain('<a ');
    expect(html).toContain(
      'data-file="src/main/resources/static/assets/protocol.js" data-start="12" data-end="35"',
    );
    expect(html).toContain('>protocol.js:12-35</button>');
    expect(html).toContain(
      'data-file="src/main/java/com/fancy/taxiagent/controller/ChatController.java" data-start="29" data-end=""',
    );
  });

  it('将行内短文件名转为跳转按钮，且不破坏外链与围栏代码块', () => {
    const md = [
      '前端护栏（`api.js` / `protocol.js`）以及 `static/assets/app.js`。',
      '外部文档见 [`README.md`](https://github.com/org/repo/blob/main/README.md)。',
      '',
      '```',
      'api.js',
      '```',
    ].join('\n');

    const html = renderCitationHtml(md);

    expect(html).toContain('data-file="api.js"');
    expect(html).toContain('data-file="protocol.js"');
    expect(html).toContain('data-file="static/assets/app.js"');
    expect(html).toContain(
      '<a href="https://github.com/org/repo/blob/main/README.md" target="_blank" rel="noopener noreferrer"><code>README.md</code></a>',
    );
    expect(html).toContain('<pre><code>api.js\n</code></pre>');
  });
});
