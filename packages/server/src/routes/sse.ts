/**
 * Server-Sent Events (SSE) 推流辅助工具。
 * 统一设置流式响应头、按事件类型写出 JSON 帧、定时发送心跳保活，并仅在客户端真实断连时触发清理回调。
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
  onClientDisconnect?: () => void,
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

  // 每 10 秒发一条 SSE 注释心跳，防止长思考期间连接被浏览器或代理闲置断开
  const keepAliveTimer = setInterval(() => {
    if (!closed && !res.writableEnded) {
      res.write(': ping\n\n');
    }
  }, 10000);
  keepAliveTimer.unref();

  const cleanup = () => {
    clearInterval(keepAliveTimer);
  };

  // 注意：POST 请求体读完后 request.raw 会立刻触发 close；只有监听 response(res) 的 close 且尚未 writableEnded，才代表客户端主动断开
  res.on('close', () => {
    cleanup();
    const abortedByClient = !closed && !res.writableEnded;
    closed = true;
    if (abortedByClient) {
      onClientDisconnect?.();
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
      cleanup();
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
