/**
 * Claude Code 与 Codex CLI 适配器事件流解析与防漂移负载单元测试。
 * 重点覆盖上下文压缩状态/边界事件、真实上下文窗口占用口径以及 Codex 续聊协议速查注入。
 */

import type { AgentStatusPhase, AgentUsage, ContextCompactionInfo } from '@codelearn/shared';
import { describe, expect, it } from 'vitest';
import { buildInterviewSystemPrompt } from '../prompts/interviewPrompt.js';
import { createClaudeEventProcessor } from './claudeAdapter.js';
import { buildCodexStdinPayload, createCodexEventProcessor } from './codexAdapter.js';

describe('Claude stream-json 事件处理器', () => {
  it('能正确识别自动压缩状态、compact_boundary 与最后一次 assistant 的真实上下文占用', () => {
    const statuses: Array<{ phase: AgentStatusPhase; detail?: string }> = [];
    const compactions: ContextCompactionInfo[] = [];
    let completedUsage: AgentUsage | undefined;

    const processLine = createClaudeEventProcessor({
      isInterview: false,
      finishOnce: (fn) => fn(),
      callbacks: {
        onExternalSessionId() {},
        onStatus(phase, detail) {
          statuses.push({ phase, detail });
        },
        onContextCompacted(info) {
          compactions.push(info);
        },
        onToolActivity() {},
        onTextDelta() {},
        onComplete(usage) {
          completedUsage = usage;
        },
        onError() {},
      },
    });

    // 1. 模拟初始化与周期性 compacting 心跳
    processLine(JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-sonnet-5' }));
    processLine(JSON.stringify({ type: 'system', subtype: 'status', status: 'compacting' }));
    processLine(JSON.stringify({ type: 'system', subtype: 'status', status: 'compacting' }));
    processLine(
      JSON.stringify({
        type: 'system',
        subtype: 'compact_boundary',
        compact_metadata: { trigger: 'auto', pre_tokens: 185000, post_tokens: 24000 },
      }),
    );

    // 2. 模拟两次连续工具/回复请求：第 1 次上下文 28k，第 2 次上下文 35k，而 result.usage 是整轮累加 63k
    processLine(
      JSON.stringify({
        type: 'assistant',
        message: {
          model: 'claude-sonnet-5',
          usage: { input_tokens: 2000, cache_read_input_tokens: 24000, cache_creation_input_tokens: 2000 },
          content: [],
        },
      }),
    );
    processLine(
      JSON.stringify({
        type: 'assistant',
        message: {
          model: 'claude-sonnet-5',
          usage: { input_tokens: 3000, cache_read_input_tokens: 30000, cache_creation_input_tokens: 2000 },
          content: [{ type: 'text', text: '压缩后继续讲解' }],
        },
      }),
    );
    processLine(
      JSON.stringify({
        type: 'result',
        is_error: false,
        usage: { input_tokens: 5000, cache_read_input_tokens: 54000, cache_creation_input_tokens: 4000, output_tokens: 420 },
        modelUsage: {
          'claude-sonnet-5': { contextWindow: 200000 },
          'claude-haiku-5': { contextWindow: 100000 },
        },
      }),
    );

    expect(statuses.filter((s) => s.phase === 'compacting')).toHaveLength(2);
    expect(compactions).toEqual([{ trigger: 'auto', preTokens: 185000, postTokens: 24000 }]);
    expect(statuses.some((s) => s.phase === 'thinking' && s.detail?.includes('185k → 24k'))).toBe(true);
    // 必须取最后一次 assistant 快照（35000），而非 result.usage 的整轮累加（63000）
    expect(completedUsage).toEqual({
      inputTokens: 5000,
      outputTokens: 420,
      contextTokens: 35000,
      contextWindow: 200000,
    });
  });

  it('无 assistant usage 时回退使用 result.usage 计算上下文大小', () => {
    let completedUsage: AgentUsage | undefined;
    const processLine = createClaudeEventProcessor({
      isInterview: false,
      finishOnce: (fn) => fn(),
      callbacks: {
        onExternalSessionId() {},
        onToolActivity() {},
        onTextDelta() {},
        onComplete(usage) {
          completedUsage = usage;
        },
        onError() {},
      },
    });

    processLine(
      JSON.stringify({
        type: 'result',
        is_error: false,
        result: '直接文本',
        usage: { input_tokens: 1200, cache_read_input_tokens: 8000, output_tokens: 100 },
        modelUsage: { 'claude-sonnet-5': { contextWindow: 200000 } },
      }),
    );

    expect(completedUsage).toEqual({
      inputTokens: 1200,
      outputTokens: 100,
      contextTokens: 9200,
      contextWindow: 200000,
    });
  });
});

describe('Codex exec --json 事件处理器与续聊防漂移', () => {
  it('正确解析上下文压缩事件，且 cached_input_tokens 不与 input_tokens 重复相加', () => {
    const statuses: Array<{ phase: AgentStatusPhase; detail?: string }> = [];
    const compactions: ContextCompactionInfo[] = [];
    let completedUsage: AgentUsage | undefined;

    const processLine = createCodexEventProcessor({
      isInterview: false,
      finishOnce: (fn) => fn(),
      callbacks: {
        onExternalSessionId() {},
        onStatus(phase, detail) {
          statuses.push({ phase, detail });
        },
        onContextCompacted(info) {
          compactions.push(info);
        },
        onToolActivity() {},
        onTextDelta() {},
        onComplete(usage) {
          completedUsage = usage;
        },
        onError() {},
      },
    });

    processLine(JSON.stringify({ type: 'item.started', item: { id: 'c1', type: 'context_compaction' } }));
    processLine(
      JSON.stringify({
        type: 'item.completed',
        item: { id: 'c1', type: 'context_compaction', pre_tokens: 120000, post_tokens: 18000 },
      }),
    );
    processLine(
      JSON.stringify({
        type: 'turn.completed',
        usage: {
          input_tokens: 48000,
          cached_input_tokens: 36000,
          output_tokens: 650,
        },
      }),
    );

    expect(statuses.some((s) => s.phase === 'compacting')).toBe(true);
    expect(compactions).toEqual([{ trigger: 'auto', preTokens: 120000, postTokens: 18000 }]);
    // OpenAI 语义中 cached_input_tokens 是 input_tokens 的子集，contextTokens 应为 48000 而非 84000
    expect(completedUsage).toEqual({
      inputTokens: 48000,
      outputTokens: 650,
      contextTokens: 48000,
      contextWindow: undefined,
    });
  });

  it('Codex 续聊时自动附带精简 Widget 契约与面试报告必填字段提醒，防止压缩后漂移', () => {
    const learnResume = buildCodexStdinPayload({
      prompt: '画一张分层架构图',
      externalSessionId: 'thread_123',
      learningStyle: 'architecture',
      sessionMode: 'learn',
      interviewConfig: null,
    });
    expect(learnResume).toContain('widget:architecture-graph');
    expect(learnResume).toContain('widget:interactive-html');
    expect(learnResume).toContain('画一张分层架构图');
    expect(learnResume).not.toContain('[System Instructions]');

    const interviewResume = buildCodexStdinPayload({
      prompt: '结束面试',
      externalSessionId: 'thread_456',
      learningStyle: 'plain',
      sessionMode: 'interview',
      interviewConfig: {
        focus: 'comprehensive',
        difficulty: 'hard',
        questionCount: 5,
        targetScope: 'src/agents',
        referenceContext: '大厂 Agent 岗：重点追问工具路由与容错',
      },
    });
    expect(interviewResume).toContain('widget:interview-report');
    expect(interviewResume).toContain('overallScore');
    expect(interviewResume).toContain('weakPoints');
    expect(interviewResume).toContain('src/agents');
    expect(interviewResume).toContain('盲听口述追问');
    expect(interviewResume).toContain('大厂 Agent 岗');
  });

  it('模拟面试 Prompt 区分盲听口述+后台验真与源码闭卷视角，并安全包裹参考面经', () => {
    const comprehensivePrompt = buildInterviewSystemPrompt({
      focus: 'comprehensive',
      difficulty: 'standard',
      questionCount: 5,
      referenceContext: '参考大厂 Agent 面经：ReAct vs Plan-and-Execute、容错与评测',
    });
    expect(comprehensivePrompt).toContain('盲听提问原则');
    expect(comprehensivePrompt).toContain('五步验真追问链');
    expect(comprehensivePrompt).toContain('工程落地与原理');
    expect(comprehensivePrompt).toContain('<reference_material>');
    expect(comprehensivePrompt).toContain('ReAct vs Plan-and-Execute');
    expect(comprehensivePrompt).toContain('【浅层答法】');
    expect(comprehensivePrompt).toContain('【高手思路】');

    const codePrompt = buildInterviewSystemPrompt({
      focus: 'code',
      difficulty: 'hard',
      questionCount: 3,
    });
    expect(codePrompt).toContain('闭卷 Code Review 风格');
    expect(codePrompt).toContain('"源码细节"');
    expect(codePrompt).not.toContain('<reference_material>');
  });
});
