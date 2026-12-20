/**
 * 流式 Markdown 交互组件围栏解析器。
 * 将任意分片到达的文本增量按行状态机切分为普通 Markdown 文本与 widget_start/delta/end 事件，
 * 并在普通文本流中插入 `[[WIDGET:<id>]]` 占位标记以保证图文混排顺序一致。
 */

import crypto from 'node:crypto';
import { resolveWidgetFence, type WidgetKind, type WidgetMode } from '@codelearn/shared';

export interface WidgetStreamCallbacks {
  onTextDelta: (delta: string) => void;
  onWidgetStart: (id: string, mode: WidgetMode, kind: WidgetKind) => void;
  onWidgetDelta: (id: string, chunk: string) => void;
  onWidgetEnd: (id: string) => void;
}

type ParserState = 'normal' | 'other_fence' | 'widget_fence';

/** 判断一行（不含换行符）是否可能是未写完的围栏前缀（最多 3 个空格后跟反引号） */
function couldBeFencePrefix(partialLine: string): boolean {
  if (partialLine.length === 0) {
    return true;
  }
  return /^ {0,3}`*$/.test(partialLine) || /^ {0,3}`{3,}[^\n]*$/.test(partialLine);
}

/** 解析完整的围栏开启行，返回反引号数量与语言标识 */
function matchFenceOpen(lineNoNewline: string): { fenceLen: number; lang: string } | null {
  const match = /^ {0,3}(`{3,})([^\n`]*)$/.exec(lineNoNewline);
  if (!match) {
    return null;
  }
  return {
    fenceLen: match[1].length,
    lang: match[2].trim(),
  };
}

/** 判断完整行是否为匹配长度的围栏闭合行 */
function isFenceClose(lineNoNewline: string, minLen: number): boolean {
  const match = /^ {0,3}(`{3,})[ \t]*$/.exec(lineNoNewline);
  return match !== null && match[1].length >= minLen;
}

/** 流式围栏状态机 */
export class WidgetStreamParser {
  private readonly callbacks: WidgetStreamCallbacks;
  private state: ParserState = 'normal';
  private openFenceLen = 3;
  private activeWidgetId: string | null = null;
  private pendingLine = '';
  private atLineStart = true;

  constructor(callbacks: WidgetStreamCallbacks) {
    this.callbacks = callbacks;
  }

  /** 喂入任意长度的流式文本分片 */
  feed(chunk: string): void {
    if (!chunk) {
      return;
    }

    let cursor = 0;
    while (cursor < chunk.length) {
      const nlIdx = chunk.indexOf('\n', cursor);
      if (nlIdx === -1) {
        this.pendingLine += chunk.slice(cursor);
        this.flushSafePartial();
        break;
      }

      const segment = chunk.slice(cursor, nlIdx + 1);
      cursor = nlIdx + 1;
      const fullLine = this.pendingLine + segment;
      this.pendingLine = '';
      this.processCompleteLine(fullLine);
      this.atLineStart = true;
    }
  }

  /** 文本流结束时冲刷残留缓冲并闭合未结束的组件块 */
  finish(): void {
    if (this.pendingLine.length > 0) {
      const leftover = this.pendingLine;
      this.pendingLine = '';
      if (this.state === 'widget_fence' && this.activeWidgetId) {
        const lineNoCr = leftover.replace(/\r$/, '');
        if (!isFenceClose(lineNoCr, this.openFenceLen)) {
          this.callbacks.onWidgetDelta(this.activeWidgetId, leftover);
        }
      } else {
        this.callbacks.onTextDelta(leftover);
      }
    }

    if (this.state === 'widget_fence' && this.activeWidgetId) {
      this.callbacks.onWidgetEnd(this.activeWidgetId);
      this.activeWidgetId = null;
      this.state = 'normal';
    }
  }

  /**
   * 对尚未遇到换行符的当前行做安全即时冲刷：
   * 一旦确认当前行绝不可能是围栏开/闭标记，立刻发出增量，保障逐 token 流畅体验。
   */
  private flushSafePartial(): void {
    if (!this.pendingLine) {
      return;
    }

    if (!this.atLineStart) {
      this.emitNonControlText(this.pendingLine);
      this.pendingLine = '';
      return;
    }

    if (!couldBeFencePrefix(this.pendingLine)) {
      this.emitNonControlText(this.pendingLine);
      this.pendingLine = '';
      this.atLineStart = false;
    }
  }

  /** 处理已包含换行符的一整行 */
  private processCompleteLine(lineWithNewline: string): void {
    const lineNoNewline = lineWithNewline.replace(/\r?\n$/, '');

    if (!this.atLineStart) {
      this.emitNonControlText(lineWithNewline);
      return;
    }

    if (this.state === 'normal') {
      const opened = matchFenceOpen(lineNoNewline);
      if (opened) {
        const resolved = resolveWidgetFence(opened.lang);
        if (resolved) {
          const widgetId = `w_${crypto.randomBytes(6).toString('hex')}`;
          this.state = 'widget_fence';
          this.openFenceLen = opened.fenceLen;
          this.activeWidgetId = widgetId;
          // 在 Markdown 流中写入占位符，确保流式渲染和持久化重载后的图文位置完全一致
          this.callbacks.onTextDelta(`\n\n[[WIDGET:${widgetId}]]\n\n`);
          this.callbacks.onWidgetStart(widgetId, resolved.mode, resolved.kind);
          return;
        }
        this.state = 'other_fence';
        this.openFenceLen = opened.fenceLen;
        this.callbacks.onTextDelta(lineWithNewline);
        return;
      }

      this.callbacks.onTextDelta(lineWithNewline);
      return;
    }

    if (this.state === 'other_fence') {
      if (isFenceClose(lineNoNewline, this.openFenceLen)) {
        this.state = 'normal';
      }
      this.callbacks.onTextDelta(lineWithNewline);
      return;
    }

    // widget_fence 状态
    if (isFenceClose(lineNoNewline, this.openFenceLen)) {
      const closingId = this.activeWidgetId;
      this.state = 'normal';
      this.activeWidgetId = null;
      if (closingId) {
        this.callbacks.onWidgetEnd(closingId);
      }
      return;
    }

    if (this.activeWidgetId) {
      this.callbacks.onWidgetDelta(this.activeWidgetId, lineWithNewline);
    }
  }

  /** 按当前状态将非控制行文本发送到普通文本或组件负载通道 */
  private emitNonControlText(text: string): void {
    if (this.state === 'widget_fence' && this.activeWidgetId) {
      this.callbacks.onWidgetDelta(this.activeWidgetId, text);
    } else {
      this.callbacks.onTextDelta(text);
    }
  }
}
