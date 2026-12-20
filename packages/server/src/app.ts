/**
 * Fastify 应用工厂模块。
 * 统一装配 CORS、静态资源（含沙箱离线库与前端构建产物）、SQLite 数据库、业务服务与全部路由。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { AgentManager } from './agents/agentManager.js';
import { AppDatabase } from './db/database.js';
import { registerEnvRoutes } from './routes/envRoutes.js';
import { registerFileRoutes } from './routes/fileRoutes.js';
import { registerPinRoutes } from './routes/pinRoutes.js';
import { registerProjectRoutes } from './routes/projectRoutes.js';
import { registerSessionRoutes } from './routes/sessionRoutes.js';
import { registerSettingsRoutes } from './routes/settingsRoutes.js';
import { SettingsService } from './services/settingsService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface CreateAppOptions {
  dbPath: string | ':memory:';
  dataDir: string;
  agentManager?: AgentManager;
  logger?: boolean;
}

export interface ServerContext {
  app: FastifyInstance;
  db: AppDatabase;
  agentManager: AgentManager;
  settingsService: SettingsService;
}

/** 创建并初始化完整的 Fastify 应用实例，供生产启动与自动化集成测试复用 */
export async function createServerApp(options: CreateAppOptions): Promise<ServerContext> {
  const app = Fastify({
    logger: options.logger ?? true,
  });

  await app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  });

  // 托管沙箱离线静态样式与基础库（位于 packages/server/public/sandbox-libs）
  const sandboxLibsDir = path.resolve(__dirname, '../public/sandbox-libs');
  if (fs.existsSync(sandboxLibsDir)) {
    await app.register(fastifyStatic, {
      root: sandboxLibsDir,
      prefix: '/sandbox-libs/',
      decorateReply: false,
    });
  }

  const db = await AppDatabase.open(options.dbPath);
  const settingsService = new SettingsService(db, options.dataDir);
  const agentManager = options.agentManager ?? new AgentManager();

  registerEnvRoutes(app);
  registerSettingsRoutes(app, settingsService);
  registerProjectRoutes(app, db, settingsService);
  registerFileRoutes(app, db);
  registerSessionRoutes(app, db, agentManager, settingsService);
  registerPinRoutes(app, db);

  // 若前端已构建静态产物，由服务端直接托管 SPA（支持单端口启动）
  const webDistDir = path.resolve(__dirname, '../../web/dist');
  if (fs.existsSync(webDistDir)) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
      decorateReply: true,
    });

    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'API 接口不存在' });
      }
      return reply.sendFile('index.html');
    });
  }

  return { app, db, agentManager, settingsService };
}
