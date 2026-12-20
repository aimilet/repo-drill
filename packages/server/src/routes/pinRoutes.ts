/**
 * 项目学习知识板（钉选交互卡片）路由。
 * 支持增删查已钉选的原生/沙箱组件卡片，以及将项目知识板导出为 Markdown 笔记。
 */

import crypto from 'node:crypto';
import type { PinnedWidgetDTO, WidgetKind, WidgetMode } from '@codelearn/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDatabase } from '../db/database.js';

interface PinRow extends Record<string, unknown> {
  id: string;
  project_id: string;
  session_id: string | null;
  message_id: string | null;
  title: string;
  mode: WidgetMode;
  kind: WidgetKind;
  payload: string;
  created_at: string;
}

function mapPinRow(row: PinRow): PinnedWidgetDTO {
  return {
    id: row.id,
    projectId: row.project_id,
    sessionId: row.session_id,
    messageId: row.message_id,
    title: row.title,
    mode: row.mode,
    kind: row.kind,
    payload: row.payload,
    createdAt: row.created_at,
  };
}

const CreatePinSchema = z.object({
  sessionId: z.string().nullable().optional(),
  messageId: z.string().nullable().optional(),
  title: z.string().min(1).max(160),
  mode: z.enum(['native', 'sandbox']),
  kind: z.enum([
    'architecture-graph',
    'sequence-stepper',
    'code-walkthrough',
    'quiz',
    'chart',
    'mermaid',
    'interactive-html',
  ]),
  payload: z.string().min(1).max(300000),
});

export function registerPinRoutes(app: FastifyInstance, db: AppDatabase): void {
  /** 查询项目下的全部已钉选卡片 */
  app.get('/api/projects/:id/pins', async (request, reply) => {
    const { id } = request.params as { id: string };
    const project = db.queryOne<{ id: string }>('SELECT id FROM projects WHERE id = ?', [id]);
    if (!project) {
      return reply.code(404).send({ error: '项目不存在' });
    }
    const rows = db.queryAll<PinRow>(
      'SELECT * FROM pinned_widgets WHERE project_id = ? ORDER BY created_at DESC',
      [id],
    );
    return rows.map(mapPinRow);
  });

  /** 钉选一张交互组件卡片到项目知识板 */
  app.post('/api/projects/:id/pins', async (request, reply) => {
    const { id: projectId } = request.params as { id: string };
    const project = db.queryOne<{ id: string }>('SELECT id FROM projects WHERE id = ?', [projectId]);
    if (!project) {
      return reply.code(404).send({ error: '项目不存在' });
    }

    const parsed = CreatePinSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: '钉选参数无效', issues: parsed.error.issues });
    }

    const pinId = `pin_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    db.execute(
      `INSERT INTO pinned_widgets(id, project_id, session_id, message_id, title, mode, kind, payload, created_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        pinId,
        projectId,
        parsed.data.sessionId ?? null,
        parsed.data.messageId ?? null,
        parsed.data.title.trim(),
        parsed.data.mode,
        parsed.data.kind,
        parsed.data.payload,
        now,
      ],
    );

    const created = db.queryOne<PinRow>('SELECT * FROM pinned_widgets WHERE id = ?', [pinId]);
    return reply.code(201).send(mapPinRow(created!));
  });

  /** 取消钉选 */
  app.delete('/api/pins/:pinId', async (request, reply) => {
    const { pinId } = request.params as { pinId: string };
    const existing = db.queryOne<PinRow>('SELECT * FROM pinned_widgets WHERE id = ?', [pinId]);
    if (!existing) {
      return reply.code(404).send({ error: '钉选记录不存在' });
    }
    db.execute('DELETE FROM pinned_widgets WHERE id = ?', [pinId]);
    return { deleted: true, id: pinId };
  });
}
