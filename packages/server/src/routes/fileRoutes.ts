/**
 * 项目源码目录树、只读文件内容与 @文件 自动补全检索路由。
 */

import type { FastifyInstance } from 'fastify';
import type { AppDatabase } from '../db/database.js';
import { listProjectTree, readProjectFile, searchProjectFiles } from '../services/fileService.js';

export function registerFileRoutes(app: FastifyInstance, db: AppDatabase): void {
  const findProjectPath = (projectId: string): string | null => {
    const row = db.queryOne<{ local_path: string }>('SELECT local_path FROM projects WHERE id = ?', [
      projectId,
    ]);
    return row ? row.local_path : null;
  };

  /** 按层懒加载文件树 */
  app.get('/api/projects/:id/tree', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { path: relDir } = request.query as { path?: string };
    const projectPath = findProjectPath(id);
    if (!projectPath) {
      return reply.code(404).send({ error: '项目不存在' });
    }
    try {
      return listProjectTree(projectPath, relDir ?? '');
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  /** 只读读取单个源码文件 */
  app.get('/api/projects/:id/file', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { path: relPath } = request.query as { path?: string };
    const projectPath = findProjectPath(id);
    if (!projectPath) {
      return reply.code(404).send({ error: '项目不存在' });
    }
    try {
      return readProjectFile(projectPath, relPath ?? '');
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  /** 检索项目相对文件路径，供输入框 @文件 引用补全使用 */
  app.get('/api/projects/:id/search-files', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { q } = request.query as { q?: string };
    const projectPath = findProjectPath(id);
    if (!projectPath) {
      return reply.code(404).send({ error: '项目不存在' });
    }
    try {
      return searchProjectFiles(projectPath, q ?? '', 30);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
