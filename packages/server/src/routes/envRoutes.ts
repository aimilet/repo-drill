/**
 * 健康检查与本机 CLI 环境探测路由。
 */

import type { FastifyInstance } from 'fastify';
import { checkLocalEnvironment } from '../services/envCheckService.js';

export function registerEnvRoutes(app: FastifyInstance): void {
  /** 服务健康检查接口 */
  app.get('/api/health', async () => ({
    status: 'ok',
    timestamp: new Date().toISOString(),
  }));

  /** 检测本机 git / gh / claude / codex 可用性与版本 */
  app.get('/api/env/check', async () => {
    return checkLocalEnvironment();
  });
}
