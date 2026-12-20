/**
 * Server-Sent Events (SSE) 推流辅助工具。
 * 统一设置流式响应头、按事件类型写出 JSON 帧，并在连接断开时触发清理回调。
 */

import type { FastifyReply, FastifyRequest } from 'fastify';

export interface SseWriter {
  send: (payload: unknown) => void;
  close: () => void;
  isClosed: () => boolean;
}

/** 初始化原始 HTTP SSE 响应流，保留允许本地前端跨域访问的头信息 */
export function initSseStream(
  request: FastifyRequest,
  reply: FastifyReply,
  onClose?: () => void,
): SseWriter {
  reply.hijack();
  const res = reply.raw;
  const origin = request.headers.origin;
  const headers: Record<string, string> = {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
  }

  res.writeHead(200, headers);
  res.flushHeaders?.();

  let closed = false;
  request.raw.on('close', () => {
    if (!closed) {
      closed = true;
      onClose?.();
    }
  });

  return {
    send(payload: unknown) {
      if (closed || res.writableEnded) {
        return;
      }
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    },
    close() {
      if (closed || res.writableEnded) {
        return;
      }
      closed = true;
      res.end();
    },
    isClosed() {
      return closed || res.writableEnded;
    },
  };
}
