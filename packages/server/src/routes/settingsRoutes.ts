/**
 * 全局应用配置与 GitHub 鉴权设置路由。
 */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { SettingsService } from '../services/settingsService.js';

const UpdateSettingsSchema = z.object({
  workspaceRoot: z.string().min(1).max(500).optional(),
  defaultEngine: z.enum(['claude', 'codex']).optional(),
  defaultReadOnly: z.boolean().optional(),
  defaultLearningStyle: z.enum(['plain', 'architecture', 'code']).optional(),
  githubAuthMode: z.enum(['auto', 'gh', 'pat', 'none']).optional(),
  githubPat: z.string().max(500).nullable().optional(),
});

export function registerSettingsRoutes(app: FastifyInstance, settingsService: SettingsService): void {
  app.get('/api/settings', async () => {
    return settingsService.getSettings();
  });

  app.put('/api/settings', async (request, reply) => {
    const parsed = UpdateSettingsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: '设置参数校验失败', issues: parsed.error.issues });
    }
    const updated = settingsService.updateSettings(parsed.data);
    app.log.info(
      {
        workspaceRoot: updated.workspaceRoot,
        defaultEngine: updated.defaultEngine,
        githubAuthMode: updated.githubAuthMode,
        hasGithubPat: updated.hasGithubPat,
      },
      '已更新全局设置',
    );
    return updated;
  });
}
