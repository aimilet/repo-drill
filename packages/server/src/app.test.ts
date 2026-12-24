/**
 * Fastify 服务端 API 与真实 SQLite 集成测试。
 * 验证设置脱敏、本地项目导入、文件树/源码读取、会话创建与流式对话持久化、以及知识板钉选流程。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentManager } from './agents/agentManager.js';
import type { AgentAdapter, AgentTurnOptions } from './agents/types.js';
import { createServerApp } from './app.js';
import { AppDatabase } from './db/database.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codelearn-app-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Server API 端到端集成', () => {
  it('完整跑通设置、项目导入、文件浏览、流式对话组件提取与钉选接口', async () => {
    const dataDir = createTempDir();
    const sampleRepo = createTempDir();
    fs.mkdirSync(path.join(sampleRepo, 'src'));
    fs.writeFileSync(path.join(sampleRepo, 'src', 'app.ts'), 'export function boot() { return true; }\n');

    // 使用最小化测试适配器验证流式事件解析与落库，不依赖外网模型调用
    const stubAdapter: AgentAdapter = {
      engine: 'claude',
      runTurn(options) {
        const done = (async () => {
          options.callbacks.onExternalSessionId('ext_sess_001');
          options.callbacks.onToolActivity({
            id: 'tool_1',
            tool: 'Read',
            target: 'src/app.ts',
            status: 'running',
          });
          options.callbacks.onToolActivity({ id: 'tool_1', tool: 'Read', status: 'done' });
          options.callbacks.onContextCompacted?.({ trigger: 'auto', preTokens: 150000, postTokens: 20000 });
          options.callbacks.onTextDelta('入口函数位于 `src/app.ts:1`。\n```widget:architecture-graph\n');
          options.callbacks.onTextDelta('{"title":"启动图","nodes":[{"id":"boot","label":"boot","filePath":"src/app.ts","line":1}],"edges":[]}\n```\n讲解完毕。');
          options.callbacks.onComplete({
            inputTokens: 100,
            outputTokens: 50,
            contextTokens: 25600,
            contextWindow: 200000,
          });
        })();
        return { abort() {}, done };
      },
    };

    const { app, db } = await createServerApp({
      dbPath: ':memory:',
      dataDir,
      agentManager: new AgentManager({ claude: stubAdapter }),
      logger: false,
    });

    try {
      // 1. 设置更新与 PAT 脱敏
      const setRes = await app.inject({
        method: 'PUT',
        url: '/api/settings',
        payload: { githubAuthMode: 'pat', githubPat: 'ghp_1234567890abcdef' },
      });
      expect(setRes.statusCode).toBe(200);
      const settings = setRes.json();
      expect(settings.hasGithubPat).toBe(true);
      expect(settings.githubPatPreview).toBe('ghp_••••cdef');
      expect(JSON.stringify(settings)).not.toContain('1234567890');

      // 2. 导入本地目录并浏览文件
      const importRes = await app.inject({
        method: 'POST',
        url: '/api/projects/import-local',
        payload: { localPath: sampleRepo, name: 'demo-repo' },
      });
      expect(importRes.statusCode).toBe(201);
      const project = importRes.json();
      expect(project.name).toBe('demo-repo');

      const treeRes = await app.inject({
        method: 'GET',
        url: `/api/projects/${project.id}/tree`,
      });
      expect(treeRes.statusCode).toBe(200);
      expect(treeRes.json()[0]).toMatchObject({ name: 'src', type: 'directory' });

      const fileRes = await app.inject({
        method: 'GET',
        url: `/api/projects/${project.id}/file?path=src/app.ts`,
      });
      expect(fileRes.statusCode).toBe(200);
      expect(fileRes.json().content).toContain('boot()');

      // 3. 创建会话并验证 SSE 流式对话与数据库持久化
      const sessRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/sessions`,
        payload: { engine: 'claude', readOnly: true },
      });
      expect(sessRes.statusCode).toBe(201);
      const session = sessRes.json();

      const chatRes = await app.inject({
        method: 'POST',
        url: `/api/sessions/${session.id}/messages`,
        payload: { prompt: '请画一下启动架构图' },
      });
      expect(chatRes.statusCode).toBe(200);
      expect(chatRes.body).toContain('"type":"context_compacted"');
      expect(chatRes.body).toContain('"type":"widget_start"');
      expect(chatRes.body).toContain('"type":"turn_complete"');

      // 会话列表应持久化最新的上下文占用与窗口上限
      const sessionsAfterRes = await app.inject({
        method: 'GET',
        url: `/api/projects/${project.id}/sessions`,
      });
      expect(sessionsAfterRes.statusCode).toBe(200);
      expect(sessionsAfterRes.json()[0]).toMatchObject({
        id: session.id,
        lastContextTokens: 25600,
        contextWindow: 200000,
      });

      const historyRes = await app.inject({
        method: 'GET',
        url: `/api/sessions/${session.id}/messages`,
      });
      const history = historyRes.json();
      expect(history).toHaveLength(2);
      expect(history[1].widgets).toHaveLength(1);
      expect(history[1].widgets[0].kind).toBe('architecture-graph');

      // 4. 钉选组件到项目知识板
      const pinRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/pins`,
        payload: {
          sessionId: session.id,
          messageId: history[1].id,
          title: '启动图',
          mode: 'native',
          kind: 'architecture-graph',
          payload: history[1].widgets[0].payload,
        },
      });
      expect(pinRes.statusCode).toBe(201);

      const pinsListRes = await app.inject({
        method: 'GET',
        url: `/api/projects/${project.id}/pins`,
      });
      expect(pinsListRes.json()).toHaveLength(1);
    } finally {
      await app.close();
      db.close();
    }
  });

  it('在真实 HTTP POST SSE 连接下，异步延迟推流不会被提前误判为断连中止', async () => {
    const dataDir = createTempDir();
    const sampleRepo = createTempDir();
    fs.writeFileSync(path.join(sampleRepo, 'hello.ts'), 'export const hi = 1;\n');

    let aborted = false;
    const delayedAdapter: AgentAdapter = {
      engine: 'claude',
      runTurn(options) {
        const done = (async () => {
          await new Promise((r) => setTimeout(r, 150));
          if (aborted) return;
          options.callbacks.onExternalSessionId('ext_delayed_1');
          options.callbacks.onTextDelta('延迟后的真实回复');
          options.callbacks.onComplete();
        })();
        return {
          abort() {
            aborted = true;
          },
          done,
        };
      },
    };

    const { app, db } = await createServerApp({
      dbPath: ':memory:',
      dataDir,
      agentManager: new AgentManager({ claude: delayedAdapter }),
      logger: false,
    });

    try {
      const address = await app.listen({ port: 0, host: '127.0.0.1' });

      const importRes = await fetch(`${address}/api/projects/import-local`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localPath: sampleRepo, name: 'sse-real-test' }),
      });
      const project = (await importRes.json()) as { id: string };

      const sessRes = await fetch(`${address}/api/projects/${project.id}/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: 'claude', readOnly: true }),
      });
      const session = (await sessRes.json()) as { id: string };

      const msgRes = await fetch(`${address}/api/sessions/${session.id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: '测试真实 POST SSE' }),
      });
      expect(msgRes.status).toBe(200);
      const sseText = await msgRes.text();
      expect(aborted).toBe(false);
      expect(sseText).toContain('延迟后的真实回复');
      expect(sseText).toContain('"type":"turn_complete"');
    } finally {
      await app.close();
      db.close();
    }
  });

  it('支持创建模拟面试会话、拦截非法 targetScope、透传面试配置并解析 interview-report', async () => {
    const dataDir = createTempDir();
    const sampleRepo = createTempDir();
    fs.writeFileSync(path.join(sampleRepo, 'index.ts'), 'export const app = 1;\n');

    let capturedTurnOptions: AgentTurnOptions | null = null;
    const interviewStub: AgentAdapter = {
      engine: 'claude',
      runTurn(options) {
        capturedTurnOptions = options;
        const done = (async () => {
          const reportJson = JSON.stringify({
            title: '模拟面试复盘报告 · 核心源码与实现',
            overallScore: 86,
            summary: '主链路清晰，异常处理有提升空间。',
            dimensions: [
              { name: '需求理解', score: 88 },
              { name: '架构设计', score: 84 },
              { name: '技术选型', score: 85 },
              { name: '源码细节', score: 82 },
              { name: '表达清晰度', score: 90 },
            ],
            weakPoints: [
              {
                topic: '异常中断清理',
                reason: '未说明超时强杀逻辑',
                studyPrompt: '请通俗讲解异常中断时的进程清理策略',
                filePath: 'index.ts',
                line: 1,
              },
            ],
            questions: [
              {
                index: 1,
                question: '简述入口模块如何初始化？',
                score: 86,
                highlights: ['准确讲出了启动顺序'],
                gaps: ['缺少失败回滚说明'],
                referenceAnswer: '入口负责加载配置与监听端口。',
                filePath: 'index.ts',
                line: 1,
              },
            ],
          });
          options.callbacks.onTextDelta(`面试结束，以下是你的复盘报告：\n\`\`\`widget:interview-report\n${reportJson}\n\`\`\`\n`);
          options.callbacks.onComplete();
        })();
        return { abort() {}, done };
      },
    };

    const { app, db } = await createServerApp({
      dbPath: ':memory:',
      dataDir,
      agentManager: new AgentManager({ claude: interviewStub }),
      logger: false,
    });

    try {
      const importRes = await app.inject({
        method: 'POST',
        url: '/api/projects/import-local',
        payload: { localPath: sampleRepo, name: 'interview-repo' },
      });
      const project = importRes.json();

      // 非法路径穿越 targetScope 必须被 400 拒绝
      const badRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/sessions`,
        payload: {
          engine: 'claude',
          mode: 'interview',
          interviewConfig: {
            focus: 'code',
            difficulty: 'hard',
            questionCount: 3,
            targetScope: '../etc/passwd',
          },
        },
      });
      expect(badRes.statusCode).toBe(400);

      // 超长 referenceContext（>2000 字）必须被 400 拒绝
      const longRefRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/sessions`,
        payload: {
          engine: 'claude',
          mode: 'interview',
          interviewConfig: {
            focus: 'comprehensive',
            difficulty: 'standard',
            questionCount: 5,
            referenceContext: 'a'.repeat(2001),
          },
        },
      });
      expect(longRefRes.statusCode).toBe(400);

      // 未传 interviewConfig 时默认启用「综合简历深挖」视角
      const defaultInterviewRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/sessions`,
        payload: {
          engine: 'claude',
          mode: 'interview',
        },
      });
      expect(defaultInterviewRes.statusCode).toBe(201);
      expect(defaultInterviewRes.json().interviewConfig).toMatchObject({
        focus: 'comprehensive',
        difficulty: 'standard',
        questionCount: 5,
      });

      // 合法面试会话创建：强制只读、自动生成语义标题并透传 referenceContext
      const createRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/sessions`,
        payload: {
          engine: 'claude',
          readOnly: false,
          mode: 'interview',
          interviewConfig: {
            focus: 'code',
            difficulty: 'hard',
            questionCount: 3,
            targetScope: 'src/agents',
            referenceContext: '重点关注 Agent 容错、工具路由与上下文压缩',
          },
        },
      });
      expect(createRes.statusCode).toBe(201);
      const session = createRes.json();
      expect(session.mode).toBe('interview');
      expect(session.readOnly).toBe(true);
      expect(session.title).toContain('模拟面试');
      expect(session.interviewConfig).toMatchObject({
        focus: 'code',
        difficulty: 'hard',
        questionCount: 3,
        targetScope: 'src/agents',
        referenceContext: '重点关注 Agent 容错、工具路由与上下文压缩',
      });

      const turnRes = await app.inject({
        method: 'POST',
        url: `/api/sessions/${session.id}/messages`,
        payload: { prompt: '请开始模拟面试并出复盘报告' },
      });
      expect(turnRes.statusCode).toBe(200);
      expect(capturedTurnOptions).not.toBeNull();
      expect(capturedTurnOptions!.sessionMode).toBe('interview');
      expect(capturedTurnOptions!.interviewConfig?.focus).toBe('code');
      expect(capturedTurnOptions!.interviewConfig?.referenceContext).toBe(
        '重点关注 Agent 容错、工具路由与上下文压缩',
      );

      // 面试会话标题不应被首条提问覆盖
      const listRes = await app.inject({
        method: 'GET',
        url: `/api/projects/${project.id}/sessions`,
      });
      const matched = listRes.json().find((s: { id: string }) => s.id === session.id);
      expect(matched.title).toBe(session.title);

      const historyRes = await app.inject({
        method: 'GET',
        url: `/api/sessions/${session.id}/messages`,
      });
      const history = historyRes.json();
      expect(history[1].widgets).toHaveLength(1);
      expect(history[1].widgets[0].kind).toBe('interview-report');
    } finally {
      await app.close();
      db.close();
    }
  });

  it('打开旧版本无 mode 列的 SQLite 数据库时能自动无损迁移', async () => {
    const dir = createTempDir();
    const legacyDbPath = path.join(dir, 'legacy.sqlite');

    // 构造一份不含 mode 与 interview_config_json 列的旧库文件
    const SQL = await initSqlJs();
    const legacy = new SQL.Database();
    legacy.run(`
      CREATE TABLE projects (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, source_type TEXT NOT NULL,
        local_path TEXT NOT NULL UNIQUE, repo_url TEXT, default_branch TEXT,
        current_ref TEXT, is_git_repo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL,
        engine TEXT NOT NULL, external_session_id TEXT, read_only INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO projects VALUES('p1','old','local','/tmp/old',NULL,NULL,NULL,0,'2026-01-01','2026-01-01');
      INSERT INTO sessions VALUES('s1','p1','老会话','claude',NULL,1,'2026-01-01','2026-01-01');
    `);
    fs.writeFileSync(legacyDbPath, Buffer.from(legacy.export()));
    legacy.close();

    const upgraded = await AppDatabase.open(legacyDbPath);
    try {
      const row = upgraded.queryOne<{
        id: string;
        mode: string;
        interview_config_json: string | null;
        last_context_tokens: number | null;
        context_window: number | null;
      }>(
        'SELECT id, mode, interview_config_json, last_context_tokens, context_window FROM sessions WHERE id = ?',
        ['s1'],
      );
      expect(row).toEqual({
        id: 's1',
        mode: 'learn',
        interview_config_json: null,
        last_context_tokens: null,
        context_window: null,
      });
    } finally {
      upgraded.close();
    }
  });
});
