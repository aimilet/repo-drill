/**
 * Fastify 服务端 API 与真实 SQLite 集成测试。
 * 验证设置脱敏、本地项目导入、文件树/源码读取、会话创建与流式对话持久化、以及知识板钉选流程。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentManager } from './agents/agentManager.js';
import type { AgentAdapter } from './agents/types.js';
import { createServerApp } from './app.js';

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
          options.callbacks.onTextDelta('入口函数位于 `src/app.ts:1`。\n```widget:architecture-graph\n');
          options.callbacks.onTextDelta('{"title":"启动图","nodes":[{"id":"boot","label":"boot","filePath":"src/app.ts","line":1}],"edges":[]}\n```\n讲解完毕。');
          options.callbacks.onComplete({ inputTokens: 100, outputTokens: 50 });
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
      expect(chatRes.body).toContain('"type":"widget_start"');
      expect(chatRes.body).toContain('"type":"turn_complete"');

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
});
