/**
 * OpenAI Codex 纯 CLI 直连适配器。
 * 通过 `codex exec -s read-only --json --skip-git-repo-check -` 执行单轮推理，
 * 通过 `codex exec resume <thread_id> --json --skip-git-repo-check -` 延续同一会话，
 * 并在每轮续聊附带精简 Widget/面试协议速查以防自动压缩后输出格式漂移。
 */

import { spawn } from 'node:child_process';
import type { AgentUsage, ContextCompactionInfo } from '@codelearn/shared';
import {
  buildInterviewResumeHint,
  buildInterviewSystemPrompt,
} from '../prompts/interviewPrompt.js';
import { buildCodexLearnResumeHint, buildLearnSystemPrompt } from '../prompts/learnPrompt.js';
import type { AgentAdapter, AgentTurnCallbacks, AgentTurnOptions, RunningAgentTurn } from './types.js';

function toPositiveInt(val: unknown): number | undefined {
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? Math.round(val) : undefined;
}

function toNonNegativeInt(val: unknown): number | undefined {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.round(val) : undefined;
}

/** 提取 Codex agent_message 事件中的纯文本内容 */
function extractCodexMessageText(item: Record<string, unknown>): string {
  if (typeof item.text === 'string') {
    return item.text;
  }
  if (Array.isArray(item.content)) {
    return item.content
      .map((part) => {
        if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
          return (part as Record<string, unknown>).text as string;
        }
        return '';
      })
      .join('');
  }
  return '';
}

/** 构造发送给 Codex stdin 的首轮/续聊负载，续聊阶段携带风格与精简 Widget 契约防压缩漂移 */
export function buildCodexStdinPayload(
  options: Pick<
    AgentTurnOptions,
    'prompt' | 'externalSessionId' | 'learningStyle' | 'sessionMode' | 'interviewConfig'
  >,
): string {
  const isInterview = options.sessionMode === 'interview' && options.interviewConfig !== null;
  const systemPrompt = isInterview
    ? buildInterviewSystemPrompt(options.interviewConfig!)
    : buildLearnSystemPrompt(options.learningStyle);
  const resumeHint = isInterview
    ? buildInterviewResumeHint(options.interviewConfig!)
    : buildCodexLearnResumeHint(options.learningStyle);

  return options.externalSessionId
    ? `${resumeHint}\n\n${options.prompt}`
    : `[System Instructions]\n${systemPrompt}\n\n[User Request]\n${options.prompt}`;
}

/** 创建 Codex exec --json 单行事件处理器（独立封装以便单元测试边界事件） */
export function createCodexEventProcessor(params: {
  isInterview: boolean;
  callbacks: AgentTurnCallbacks;
  finishOnce: (fn: () => void) => void;
}): (rawLine: string) => void {
  const { isInterview, callbacks, finishOnce } = params;
  // 记录每条 agent_message 已推送的长度，防止 updated + completed 重复发送文本
  const emittedLengthByItem = new Map<string, number>();
  let latestContextTokens: number | undefined;
  let latestContextWindow: number | undefined;

  const emitCompacted = (raw: Record<string, unknown>) => {
    const trigger = raw.trigger === 'manual' ? 'manual' : 'auto';
    const preTokens = toPositiveInt(raw.pre_tokens ?? raw.preTokens ?? raw.tokens_before);
    const postTokens = toPositiveInt(raw.post_tokens ?? raw.postTokens ?? raw.tokens_after);
    if (postTokens !== undefined) {
      latestContextTokens = postTokens;
    }
    const info: ContextCompactionInfo = { trigger, preTokens, postTokens };
    callbacks.onContextCompacted?.(info);
    callbacks.onStatus?.('thinking', 'Codex 上下文自动压缩完成，继续推理');
  };

  return (rawLine: string) => {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      return;
    }

    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    const evtType = evt.type;

    if (evtType === 'thread.started' && typeof evt.thread_id === 'string') {
      callbacks.onExternalSessionId(evt.thread_id);
      return;
    }

    if (evtType === 'turn.started') {
      callbacks.onStatus?.(
        'thinking',
        isInterview ? '面试官正在审题并构思追问' : 'Codex 正在分析项目与思考',
      );
      return;
    }

    if (evtType === 'context_compacted' || evtType === 'context_compaction') {
      emitCompacted(evt);
      return;
    }

    if (
      (evtType === 'item.started' || evtType === 'item.updated' || evtType === 'item.completed') &&
      evt.item &&
      typeof evt.item === 'object'
    ) {
      const item = evt.item as Record<string, unknown>;
      const itemId = typeof item.id === 'string' ? item.id : 'codex_item';
      const itemType = item.type;
      const isDone = evtType === 'item.completed';

      if (itemType === 'context_compaction' || itemType === 'compaction') {
        if (isDone) {
          emitCompacted(item);
        } else {
          callbacks.onStatus?.('compacting', 'Codex 正在自动压缩历史上下文');
        }
        return;
      }

      if (itemType === 'reasoning') {
        callbacks.onStatus?.('thinking', 'Codex 正在推理');
        return;
      }

      if (itemType === 'agent_message' || itemType === 'message') {
        const fullText = extractCodexMessageText(item);
        const prevLen = emittedLengthByItem.get(itemId) ?? 0;
        if (fullText.length > prevLen) {
          if (prevLen === 0) {
            callbacks.onStatus?.('writing');
          }
          callbacks.onTextDelta(fullText.slice(prevLen));
          emittedLengthByItem.set(itemId, fullText.length);
        }
        return;
      }

      if (itemType === 'command_execution') {
        const cmd = typeof item.command === 'string' ? item.command : undefined;
        const shortCmd = cmd && cmd.length > 80 ? `${cmd.slice(0, 77)}...` : cmd;
        if (!isDone) {
          callbacks.onStatus?.('reading', shortCmd ?? '执行只读检索');
        }
        callbacks.onToolActivity({
          id: itemId,
          tool: 'Shell',
          target: shortCmd,
          status: isDone ? 'done' : 'running',
        });
        return;
      }

      if (itemType === 'file_change') {
        callbacks.onToolActivity({
          id: itemId,
          tool: 'FileChange',
          status: isDone ? 'done' : 'running',
        });
        return;
      }

      if (itemType === 'mcp_tool_call') {
        callbacks.onToolActivity({
          id: itemId,
          tool: typeof item.tool === 'string' ? item.tool : 'MCP',
          status: isDone ? 'done' : 'running',
        });
      }
      return;
    }

    if (evtType === 'turn.completed') {
      const usageObj = evt.usage && typeof evt.usage === 'object' ? (evt.usage as Record<string, unknown>) : null;
      const inputTokens = toNonNegativeInt(usageObj?.input_tokens);
      const outputTokens = toNonNegativeInt(usageObj?.output_tokens);
      // OpenAI 语义中 cached_input_tokens 为 input_tokens 的子集，严禁与 input_tokens 重复相加
      const contextTokens = (inputTokens && inputTokens > 0 ? inputTokens : undefined) ?? latestContextTokens;
      const contextWindow =
        toPositiveInt(
          evt.context_window ??
            evt.contextWindow ??
            evt.model_context_window ??
            usageObj?.context_window ??
            usageObj?.contextWindow,
        ) ?? latestContextWindow;
      const hasUsage =
        inputTokens !== undefined ||
        outputTokens !== undefined ||
        contextTokens !== undefined ||
        contextWindow !== undefined;
      const usage: AgentUsage | undefined = hasUsage
        ? { inputTokens, outputTokens, contextTokens, contextWindow }
        : undefined;
      finishOnce(() => callbacks.onComplete(usage));
      return;
    }

    if (evtType === 'turn.failed' || evtType === 'error') {
      const errObj = evt.error && typeof evt.error === 'object' ? (evt.error as Record<string, unknown>) : null;
      const msg =
        (typeof evt.message === 'string' && evt.message) ||
        (errObj && typeof errObj.message === 'string' && errObj.message) ||
        'Codex 执行失败';
      finishOnce(() => callbacks.onError('CODEX_TURN_ERROR', msg));
    }
  };
}

/** Codex CLI 适配器实现 */
export class CodexCliAdapter implements AgentAdapter {
  readonly engine = 'codex' as const;

  runTurn(options: AgentTurnOptions): RunningAgentTurn {
    const sandboxMode = options.readOnly ? 'read-only' : 'workspace-write';
    const args: string[] = options.externalSessionId
      ? [
          'exec',
          '-s',
          sandboxMode,
          '-c',
          'approval_policy="never"',
          'resume',
          options.externalSessionId,
          '--json',
          '--skip-git-repo-check',
          '-',
        ]
      : [
          'exec',
          '-s',
          sandboxMode,
          '-c',
          'approval_policy="never"',
          '--json',
          '--skip-git-repo-check',
          '-',
        ];

    const isInterview = options.sessionMode === 'interview' && options.interviewConfig !== null;
    const stdinPayload = buildCodexStdinPayload(options);

    const child = spawn('codex', args, {
      cwd: options.cwd,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    let aborted = false;
    let settled = false;
    let stdoutBuffer = '';
    const stderrLines: string[] = [];

    const finishOnce = (fn: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      fn();
    };

    const handleJsonLine = createCodexEventProcessor({
      isInterview,
      callbacks: options.callbacks,
      finishOnce,
    });

    const done = new Promise<void>((resolve) => {
      child.stdout.on('data', (buf: Buffer) => {
        stdoutBuffer += buf.toString('utf8');
        let idx = stdoutBuffer.indexOf('\n');
        while (idx !== -1) {
          const line = stdoutBuffer.slice(0, idx);
          stdoutBuffer = stdoutBuffer.slice(idx + 1);
          handleJsonLine(line);
          idx = stdoutBuffer.indexOf('\n');
        }
      });

      child.stderr.on('data', (buf: Buffer) => {
        const text = buf.toString('utf8').trim();
        if (text) {
          stderrLines.push(text);
          if (stderrLines.length > 20) stderrLines.shift();
        }
      });

      child.on('error', (err) => {
        finishOnce(() => options.callbacks.onError('CODEX_SPAWN_ERROR', `无法启动 codex CLI：${err.message}`));
        resolve();
      });

      child.on('close', (code) => {
        if (stdoutBuffer.trim().length > 0) {
          handleJsonLine(stdoutBuffer);
          stdoutBuffer = '';
        }
        if (aborted) {
          finishOnce(() => options.callbacks.onError('ABORTED', '已停止生成'));
        } else if (code !== 0) {
          const detail = stderrLines.slice(-3).join(' | ') || `退出码 ${code}`;
          finishOnce(() => options.callbacks.onError('CODEX_EXIT_ERROR', `Codex 异常退出：${detail}`));
        } else {
          finishOnce(() => options.callbacks.onComplete());
        }
        resolve();
      });
    });

    child.stdin.end(stdinPayload, 'utf8');

    const abort = () => {
      if (aborted || child.killed) {
        return;
      }
      aborted = true;
      child.kill('SIGTERM');
      setTimeout(() => {
        if (!child.killed) {
          child.kill('SIGKILL');
        }
      }, 3000).unref();
    };

    return { abort, done };
  }
}
