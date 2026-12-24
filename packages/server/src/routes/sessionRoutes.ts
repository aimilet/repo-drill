/**
 * 学习会话与流式 AI 对话路由。
 * 负责会话增删查、历史消息读取、拉起对应 CLI 适配器并通过 WidgetStreamParser 推送 SSE 事件，以及中断生成。
 */

import crypto from 'node:crypto';
import type {
  AgentEvent,
  AgentUsage,
  InterviewConfig,
  MessageDTO,
  SessionDTO,
  SessionMode,
  ToolActivityItem,
  WidgetBlockDTO,
} from '@codelearn/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AgentManager } from '../agents/agentManager.js';
import { WidgetStreamParser } from '../agents/widgetStreamParser.js';
import type { AppDatabase } from '../db/database.js';
import { formatInterviewSessionTitle } from '../prompts/interviewPrompt.js';
import type { SettingsService } from '../services/settingsService.js';
import { initSseStream } from './sse.js';

interface SessionRow extends Record<string, unknown> {
  id: string;
  project_id: string;
  title: string;
  engine: 'claude' | 'codex';
  mode: string | null;
  interview_config_json: string | null;
  external_session_id: string | null;
  read_only: number;
  last_context_tokens: number | null;
  context_window: number | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow extends Record<string, unknown> {
  id: string;
  session_id: string;
  role: 'user' | 'assistant';
  content_markdown: string;
  tool_logs_json: string;
  widgets_json: string;
  created_at: string;
}

const DEFAULT_INTERVIEW_CONFIG: InterviewConfig = {
  focus: 'comprehensive',
  difficulty: 'standard',
  questionCount: 5,
};

/** 校验面试聚焦范围必须是安全相对路径，拦截绝对路径、盘符与目录穿越 */
function isSafeTargetScope(raw: string): boolean {
  const normalized = raw.replace(/\\/g, '/').trim();
  if (!normalized || normalized.length > 160) return false;
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return false;
  if (normalized.includes('\0')) return false;
  return !normalized.split('/').some((seg) => seg === '..');
}

function parseInterviewConfig(rawJson: string | null): InterviewConfig | null {
  if (!rawJson) return null;
  try {
    const parsed = InterviewConfigSchema.safeParse(JSON.parse(rawJson));
    return parsed.success ? parsed.data : DEFAULT_INTERVIEW_CONFIG;
  } catch {
    return DEFAULT_INTERVIEW_CONFIG;
  }
}

function mapSessionRow(row: SessionRow): SessionDTO {
  const mode: SessionMode = row.mode === 'interview' ? 'interview' : 'learn';
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    engine: row.engine,
    mode,
    interviewConfig: mode === 'interview' ? parseInterviewConfig(row.interview_config_json) : null,
    externalSessionId: row.external_session_id,
    readOnly: Boolean(row.read_only),
    lastContextTokens: typeof row.last_context_tokens === 'number' ? row.last_context_tokens : null,
    contextWindow: typeof row.context_window === 'number' ? row.context_window : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessageRow(row: MessageRow): MessageDTO {
  let toolLogs: ToolActivityItem[] = [];
  let widgets: WidgetBlockDTO[] = [];
  try {
    toolLogs = JSON.parse(row.tool_logs_json) as ToolActivityItem[];
  } catch {
    toolLogs = [];
  }
  try {
    widgets = JSON.parse(row.widgets_json) as WidgetBlockDTO[];
  } catch {
    widgets = [];
  }
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    contentMarkdown: row.content_markdown,
    toolLogs,
    widgets,
    createdAt: row.created_at,
  };
}

const InterviewConfigSchema = z.object({
  focus: z.enum(['architecture', 'code', 'comprehensive']).default('comprehensive'),
  difficulty: z.enum(['gentle', 'standard', 'hard']).default('standard'),
  questionCount: z.union([z.literal(3), z.literal(5), z.literal(8)]).default(5),
  targetScope: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((v) => (v && v.length > 0 ? v.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : undefined))
    .refine((v) => v === undefined || isSafeTargetScope(v), {
      message: '考察范围必须为合法的项目内相对路径',
    }),
  referenceContext: z
    .string()
    .trim()
    .max(2000, '参考面经或岗位偏好最多 2000 字')
    .optional()
    .transform((v) => {
      if (!v) return undefined;
      const cleaned = v.replace(/\0/g, '').trim();
      return cleaned.length > 0 ? cleaned : undefined;
    }),
});

const CreateSessionSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  engine: z.enum(['claude', 'codex']),
  readOnly: z.boolean().default(true),
  mode: z.enum(['learn', 'interview']).default('learn'),
  interviewConfig: InterviewConfigSchema.optional(),
});

const SendMessageSchema = z.object({
  prompt: z.string().min(1).max(50000),
  learningStyle: z.enum(['plain', 'architecture', 'code']).optional(),
});

export function registerSessionRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  agentManager: AgentManager,
  settingsService: SettingsService,
): void {
  /** 获取项目下所有学习会话 */
  app.get('/api/projects/:id/sessions', async (request, reply) => {
    const { id } = request.params as { id: string };
    const project = db.queryOne<{ id: string }>('SELECT id FROM projects WHERE id = ?', [id]);
    if (!project) {
      return reply.code(404).send({ error: '项目不存在' });
    }
    const rows = db.queryAll<SessionRow>(
      'SELECT * FROM sessions WHERE project_id = ? ORDER BY updated_at DESC',
      [id],
    );
    return rows.map(mapSessionRow);
  });

  /** 在指定项目下新建学习会话 */
  app.post('/api/projects/:id/sessions', async (request, reply) => {
    const { id: projectId } = request.params as { id: string };
    const project = db.queryOne<{ id: string }>('SELECT id FROM projects WHERE id = ?', [projectId]);
    if (!project) {
      return reply.code(404).send({ error: '项目不存在' });
    }

    const parsed = CreateSessionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: '会话参数无效', issues: parsed.error.issues });
    }

    const sessionId = `sess_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const mode: SessionMode = parsed.data.mode;
    const interviewConfig: InterviewConfig | null =
      mode === 'interview' ? (parsed.data.interviewConfig ?? DEFAULT_INTERVIEW_CONFIG) : null;
    // 模拟面试会话默认强制只读保护，防止面试官改写项目代码
    const effectiveReadOnly = mode === 'interview' ? true : parsed.data.readOnly;
    const title =
      parsed.data.title?.trim() ||
      (interviewConfig
        ? formatInterviewSessionTitle(interviewConfig)
        : `新对话 (${parsed.data.engine === 'claude' ? 'Claude Code' : 'Codex'})`);

    db.execute(
      `INSERT INTO sessions(id, project_id, title, engine, mode, interview_config_json, external_session_id, read_only, created_at, updated_at)
       VALUES(?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
      [
        sessionId,
        projectId,
        title,
        parsed.data.engine,
        mode,
        interviewConfig ? JSON.stringify(interviewConfig) : null,
        effectiveReadOnly ? 1 : 0,
        now,
        now,
      ],
    );

    const created = db.queryOne<SessionRow>('SELECT * FROM sessions WHERE id = ?', [sessionId]);
    return reply.code(201).send(mapSessionRow(created!));
  });

  /** 删除指定会话并终止其活跃子进程 */
  app.delete('/api/sessions/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = db.queryOne<SessionRow>('SELECT * FROM sessions WHERE id = ?', [id]);
    if (!existing) {
      return reply.code(404).send({ error: '会话不存在' });
    }
    agentManager.abort(id);
    db.execute('DELETE FROM sessions WHERE id = ?', [id]);
    return { deleted: true, id };
  });

  /** 读取会话历史消息 */
  app.get('/api/sessions/:id/messages', async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = db.queryOne<SessionRow>('SELECT * FROM sessions WHERE id = ?', [id]);
    if (!session) {
      return reply.code(404).send({ error: '会话不存在' });
    }
    const rows = db.queryAll<MessageRow>(
      'SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC',
      [id],
    );
    return rows.map(mapMessageRow);
  });

  /** 中断指定会话的活跃生成 */
  app.post('/api/sessions/:id/abort', async (request) => {
    const { id } = request.params as { id: string };
    const aborted = agentManager.abort(id);
    return { aborted, sessionId: id };
  });

  /** 发送提问并通过 SSE 实时流式推送 AgentEvent */
  app.post('/api/sessions/:id/messages', async (request, reply) => {
    const { id: sessionId } = request.params as { id: string };
    const session = db.queryOne<SessionRow>('SELECT * FROM sessions WHERE id = ?', [sessionId]);
    if (!session) {
      return reply.code(404).send({ error: '会话不存在' });
    }

    const project = db.queryOne<{ id: string; local_path: string }>(
      'SELECT id, local_path FROM projects WHERE id = ?',
      [session.project_id],
    );
    if (!project) {
      return reply.code(404).send({ error: '关联项目不存在' });
    }

    const parsed = SendMessageSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: '提问内容不能为空或超出长度限制' });
    }

    const prompt = parsed.data.prompt.trim();
    const userMsgId = `msg_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();

    // 写入用户消息；若是首条消息则用提问前 28 字自动更新会话标题
    db.execute(
      `INSERT INTO messages(id, session_id, role, content_markdown, tool_logs_json, widgets_json, created_at)
       VALUES(?, ?, 'user', ?, '[]', '[]', ?)`,
      [userMsgId, sessionId, prompt, now],
    );

    const sessionDto = mapSessionRow(session);
    const msgCount = db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM messages WHERE session_id = ?',
      [sessionId],
    );
    // 仅普通学习会话用首条提问覆盖默认标题；模拟面试会话保留「视角 + 题量」语义化标题
    if (sessionDto.mode === 'learn' && msgCount && Number(msgCount.cnt) === 1) {
      const compactTitle = prompt.replace(/\s+/g, ' ').slice(0, 28);
      db.execute('UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?', [
        compactTitle,
        now,
        sessionId,
      ]);
    } else {
      db.execute('UPDATE sessions SET updated_at = ? WHERE id = ?', [now, sessionId]);
    }

    const sse = initSseStream(request, reply, () => {
      // 前端关闭 SSE 连接时主动终止 CLI 子进程，避免后台空跑
      agentManager.abort(sessionId);
    });
    const emit = (event: AgentEvent) => sse.send(event);

    let accumulatedMarkdown = '';
    const toolMap = new Map<string, ToolActivityItem>();
    const widgetList: WidgetBlockDTO[] = [];
    const widgetMap = new Map<string, WidgetBlockDTO>();
    let latestExternalSessionId = session.external_session_id;
    let persisted = false;

    const parser = new WidgetStreamParser({
      onTextDelta(delta) {
        accumulatedMarkdown += delta;
        emit({ type: 'text_delta', delta });
      },
      onWidgetStart(id, mode, kind) {
        const block: WidgetBlockDTO = { id, mode, kind, payload: '', complete: false };
        widgetList.push(block);
        widgetMap.set(id, block);
        emit({ type: 'widget_start', id, mode, kind });
      },
      onWidgetDelta(id, chunk) {
        const block = widgetMap.get(id);
        if (block) {
          block.payload += chunk;
        }
        emit({ type: 'widget_delta', id, chunk });
      },
      onWidgetEnd(id) {
        const block = widgetMap.get(id);
        if (block) {
          block.complete = true;
        }
        emit({ type: 'widget_end', id });
      },
    });

    const persistAssistantMessage = (usage?: AgentUsage): string => {
      const assistantMsgId = `msg_${crypto.randomBytes(6).toString('hex')}`;
      if (persisted) {
        return assistantMsgId;
      }
      persisted = true;
      const doneAt = new Date().toISOString();
      db.execute(
        `INSERT INTO messages(id, session_id, role, content_markdown, tool_logs_json, widgets_json, created_at)
         VALUES(?, ?, 'assistant', ?, ?, ?, ?)`,
        [
          assistantMsgId,
          sessionId,
          accumulatedMarkdown,
          JSON.stringify(Array.from(toolMap.values())),
          JSON.stringify(widgetList),
          doneAt,
        ],
      );
      const nextContextTokens =
        typeof usage?.contextTokens === 'number' && usage.contextTokens > 0
          ? Math.round(usage.contextTokens)
          : null;
      const nextContextWindow =
        typeof usage?.contextWindow === 'number' && usage.contextWindow > 0
          ? Math.round(usage.contextWindow)
          : null;
      db.execute(
        `UPDATE sessions
         SET external_session_id = ?,
             last_context_tokens = COALESCE(?, last_context_tokens),
             context_window = COALESCE(?, context_window),
             updated_at = ?
         WHERE id = ?`,
        [latestExternalSessionId, nextContextTokens, nextContextWindow, doneAt, sessionId],
      );
      return assistantMsgId;
    };

    emit({
      type: 'session_ready',
      sessionId,
      externalSessionId: latestExternalSessionId ?? undefined,
      engine: session.engine,
    });

    try {
      const learningStyle =
        parsed.data.learningStyle ?? settingsService.getSettings().defaultLearningStyle;

      app.log.info(
        {
          sessionId,
          engine: session.engine,
          mode: sessionDto.mode,
          cwd: project.local_path,
          readOnly: Boolean(session.read_only),
          learningStyle,
        },
        '开始执行本地 CLI 推理轮次',
      );

      const running = agentManager.startTurn(sessionId, session.engine, {
        cwd: project.local_path,
        prompt,
        externalSessionId: session.external_session_id,
        readOnly: Boolean(session.read_only),
        learningStyle,
        sessionMode: sessionDto.mode,
        interviewConfig: sessionDto.interviewConfig,
        callbacks: {
          onExternalSessionId(extId) {
            if (extId && extId !== latestExternalSessionId) {
              latestExternalSessionId = extId;
              db.execute('UPDATE sessions SET external_session_id = ? WHERE id = ?', [extId, sessionId]);
              emit({
                type: 'session_ready',
                sessionId,
                externalSessionId: extId,
                engine: session.engine,
              });
            }
          },
          onStatus(phase, detail) {
            emit({ type: 'status', phase, detail });
          },
          onContextCompacted(info) {
            if (typeof info.postTokens === 'number' && info.postTokens > 0) {
              db.execute('UPDATE sessions SET last_context_tokens = ? WHERE id = ?', [
                Math.round(info.postTokens),
                sessionId,
              ]);
            }
            app.log.info({ sessionId, engine: session.engine, ...info }, '检测到底层 CLI 上下文压缩');
            emit({ type: 'context_compacted', ...info });
          },
          onToolActivity(item) {
            const prev = toolMap.get(item.id);
            const merged: ToolActivityItem = {
              id: item.id,
              tool: item.tool === 'Tool' && prev ? prev.tool : item.tool,
              target: item.target ?? prev?.target,
              status: item.status,
            };
            toolMap.set(item.id, merged);
            emit({ type: 'tool_activity', ...merged });
          },
          onTextDelta(delta) {
            parser.feed(delta);
          },
          onComplete(usage) {
            parser.finish();
            const messageId = persistAssistantMessage(usage);
            emit({ type: 'turn_complete', messageId, usage });
            sse.close();
          },
          onError(code, message) {
            parser.finish();
            if (accumulatedMarkdown.trim().length > 0 || widgetList.length > 0) {
              persistAssistantMessage();
            }
            emit({ type: 'error', code, message });
            sse.close();
          },
        },
      });

      await running.done;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      emit({ type: 'error', code: 'TURN_START_FAILED', message });
      sse.close();
    }
  });
}
