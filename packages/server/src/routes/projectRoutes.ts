/**
 * 学习项目管理与 Git 操作路由。
 * 支持本地目录浏览/导入、GitHub 仓库浅克隆（SSE 实时进度）、分支/Tag 列表与切换、git pull 及移除项目记录。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CloneProgressEvent, ProjectDTO } from '@codelearn/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDatabase } from '../db/database.js';
import {
  browseLocalDirectories,
  checkoutGitRef,
  cloneGithubRepository,
  inspectLocalGitInfo,
  listGitRefs,
  pullGitRepo,
} from '../services/gitService.js';
import { normalizeUserPath } from '../services/pathUtils.js';
import type { SettingsService } from '../services/settingsService.js';
import { initSseStream } from './sse.js';

interface ProjectRow extends Record<string, unknown> {
  id: string;
  name: string;
  source_type: 'local' | 'github';
  local_path: string;
  repo_url: string | null;
  default_branch: string | null;
  current_ref: string | null;
  is_git_repo: number;
  created_at: string;
  updated_at: string;
}

/** 将数据库行转换为共享 ProjectDTO */
export function mapProjectRow(row: ProjectRow): ProjectDTO {
  return {
    id: row.id,
    name: row.name,
    sourceType: row.source_type,
    localPath: row.local_path,
    repoUrl: row.repo_url,
    defaultBranch: row.default_branch,
    currentRef: row.current_ref,
    isGitRepo: Boolean(row.is_git_repo),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const ImportLocalSchema = z.object({
  localPath: z.string().min(1).max(1000),
  name: z.string().min(1).max(120).optional(),
});

const CloneGithubSchema = z.object({
  repoInput: z.string().min(1).max(300),
  branch: z.string().max(120).optional(),
  workspaceRoot: z.string().min(1).max(500).optional(),
});

const CheckoutSchema = z.object({
  ref: z.string().min(1).max(120),
});

export function registerProjectRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  settingsService: SettingsService,
): void {
  /** 获取已导入项目列表 */
  app.get('/api/projects', async () => {
    const rows = db.queryAll<ProjectRow>('SELECT * FROM projects ORDER BY updated_at DESC');
    return rows.map(mapProjectRow);
  });

  /** 浏览本机目录结构，供导入本地项目弹窗选择文件夹 */
  app.get('/api/projects/browse', async (request, reply) => {
    const query = request.query as { dir?: string };
    try {
      return browseLocalDirectories(query.dir);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  /** 导入本地已有项目目录（原地只读引用） */
  app.post('/api/projects/import-local', async (request, reply) => {
    const parsed = ImportLocalSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: '导入参数无效', issues: parsed.error.issues });
    }

    const resolvedPath = normalizeUserPath(parsed.data.localPath);
    if (!resolvedPath || !fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isDirectory()) {
      return reply.code(400).send({ error: `本地目录不存在：${resolvedPath || parsed.data.localPath}` });
    }

    const canonicalPath = fs.realpathSync(resolvedPath);
    const existing = db.queryOne<ProjectRow>('SELECT * FROM projects WHERE local_path = ?', [canonicalPath]);
    const gitInfo = await inspectLocalGitInfo(canonicalPath);
    const now = new Date().toISOString();

    if (existing) {
      db.execute(
        'UPDATE projects SET current_ref = ?, default_branch = ?, repo_url = ?, is_git_repo = ?, updated_at = ? WHERE id = ?',
        [
          gitInfo.currentRef,
          gitInfo.defaultBranch,
          gitInfo.repoUrl,
          gitInfo.isGitRepo ? 1 : 0,
          now,
          existing.id,
        ],
      );
      const updated = db.queryOne<ProjectRow>('SELECT * FROM projects WHERE id = ?', [existing.id]);
      return mapProjectRow(updated!);
    }

    const id = `proj_${crypto.randomBytes(6).toString('hex')}`;
    const name = parsed.data.name?.trim() || path.basename(canonicalPath);
    db.execute(
      `INSERT INTO projects(id, name, source_type, local_path, repo_url, default_branch, current_ref, is_git_repo, created_at, updated_at)
       VALUES(?, ?, 'local', ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        name,
        canonicalPath,
        gitInfo.repoUrl,
        gitInfo.defaultBranch,
        gitInfo.currentRef,
        gitInfo.isGitRepo ? 1 : 0,
        now,
        now,
      ],
    );

    app.log.info({ projectId: id, localPath: canonicalPath }, '已导入本地项目');
    const created = db.queryOne<ProjectRow>('SELECT * FROM projects WHERE id = ?', [id]);
    return reply.code(201).send(mapProjectRow(created!));
  });

  /** 克隆 GitHub 仓库并通过 SSE 实时回传克隆进度 */
  app.post('/api/projects/clone', async (request, reply) => {
    const parsed = CloneGithubSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'GitHub 仓库参数无效', issues: parsed.error.issues });
    }

    const sse = initSseStream(request, reply);
    const send = (evt: CloneProgressEvent) => sse.send(evt);

    try {
      const settings = settingsService.getSettings();
      const workspaceRoot = parsed.data.workspaceRoot?.trim() || settings.workspaceRoot;
      const token = await settingsService.resolveGithubToken();

      send({ type: 'progress', stage: 'prepare', message: '正在校验仓库地址与鉴权配置...' });

      const result = await cloneGithubRepository({
        repoInput: parsed.data.repoInput,
        workspaceRoot,
        token,
        branch: parsed.data.branch,
        onProgress(stage, message) {
          send({ type: 'progress', stage, message });
        },
      });

      const canonicalPath = fs.realpathSync(result.localPath);
      const existing = db.queryOne<ProjectRow>('SELECT * FROM projects WHERE local_path = ?', [canonicalPath]);
      const now = new Date().toISOString();

      let project: ProjectDTO;
      if (existing) {
        db.execute(
          'UPDATE projects SET repo_url = ?, default_branch = ?, current_ref = ?, is_git_repo = 1, updated_at = ? WHERE id = ?',
          [result.parsed.httpsUrl, result.gitInfo.defaultBranch, result.gitInfo.currentRef, now, existing.id],
        );
        const row = db.queryOne<ProjectRow>('SELECT * FROM projects WHERE id = ?', [existing.id]);
        project = mapProjectRow(row!);
      } else {
        const id = `proj_${crypto.randomBytes(6).toString('hex')}`;
        const name = `${result.parsed.owner}/${result.parsed.repo}`;
        db.execute(
          `INSERT INTO projects(id, name, source_type, local_path, repo_url, default_branch, current_ref, is_git_repo, created_at, updated_at)
           VALUES(?, ?, 'github', ?, ?, ?, ?, 1, ?, ?)`,
          [
            id,
            name,
            canonicalPath,
            result.parsed.httpsUrl,
            result.gitInfo.defaultBranch,
            result.gitInfo.currentRef,
            now,
            now,
          ],
        );
        const row = db.queryOne<ProjectRow>('SELECT * FROM projects WHERE id = ?', [id]);
        project = mapProjectRow(row!);
      }

      app.log.info({ projectId: project.id, repo: project.name, reused: result.reused }, 'GitHub 仓库导入完成');
      send({ type: 'done', project });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      app.log.error({ err: message }, 'GitHub 仓库克隆失败');
      send({ type: 'error', message });
    } finally {
      sse.close();
    }
  });

  /** 移除项目记录（仅删除工作台元数据，不删除磁盘上的源码文件） */
  app.delete('/api/projects/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = db.queryOne<ProjectRow>('SELECT * FROM projects WHERE id = ?', [id]);
    if (!existing) {
      return reply.code(404).send({ error: '项目不存在' });
    }
    db.execute('DELETE FROM projects WHERE id = ?', [id]);
    app.log.info({ projectId: id }, '已从工作台移除项目记录');
    return { deleted: true, id };
  });

  /** 获取项目的 Git 分支与 Tag 列表 */
  app.get('/api/projects/:id/git/refs', async (request, reply) => {
    const { id } = request.params as { id: string };
    const project = db.queryOne<ProjectRow>('SELECT * FROM projects WHERE id = ?', [id]);
    if (!project) {
      return reply.code(404).send({ error: '项目不存在' });
    }
    return listGitRefs(project.local_path);
  });

  /** 切换项目 Git 分支或 Tag */
  app.post('/api/projects/:id/git/checkout', async (request, reply) => {
    const { id } = request.params as { id: string };
    const project = db.queryOne<ProjectRow>('SELECT * FROM projects WHERE id = ?', [id]);
    if (!project) {
      return reply.code(404).send({ error: '项目不存在' });
    }
    const parsed = CheckoutSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: '分支或 Tag 参数无效' });
    }
    try {
      const token = await settingsService.resolveGithubToken();
      const gitInfo = await checkoutGitRef(project.local_path, parsed.data.ref, token);
      const now = new Date().toISOString();
      db.execute('UPDATE projects SET current_ref = ?, updated_at = ? WHERE id = ?', [
        gitInfo.currentRef,
        now,
        id,
      ]);
      const updated = db.queryOne<ProjectRow>('SELECT * FROM projects WHERE id = ?', [id]);
      return mapProjectRow(updated!);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  /** 拉取项目最新远端提交 */
  app.post('/api/projects/:id/git/pull', async (request, reply) => {
    const { id } = request.params as { id: string };
    const project = db.queryOne<ProjectRow>('SELECT * FROM projects WHERE id = ?', [id]);
    if (!project) {
      return reply.code(404).send({ error: '项目不存在' });
    }
    try {
      const token = await settingsService.resolveGithubToken();
      const gitInfo = await pullGitRepo(project.local_path, token);
      const now = new Date().toISOString();
      db.execute('UPDATE projects SET current_ref = ?, updated_at = ? WHERE id = ?', [
        gitInfo.currentRef,
        now,
        id,
      ]);
      const updated = db.queryOne<ProjectRow>('SELECT * FROM projects WHERE id = ?', [id]);
      return mapProjectRow(updated!);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
