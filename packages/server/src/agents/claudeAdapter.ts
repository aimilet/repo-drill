/**
 * Claude Code 纯 CLI 直连适配器。
 * 通过 `claude -p --output-format stream-json --verbose --include-partial-messages` 执行单轮推理，
 * 使用 `--resume` 延续会话、监听自动压缩与上下文窗口快照，并在默认只读模式下显式禁用写文件与 Bash 工具。
 */

import { spawn } from 'node:child_process';
import type { AgentUsage, ContextCompactionInfo } from '@codelearn/shared';
import { buildInterviewSystemPrompt } from '../prompts/interviewPrompt.js';
import { buildLearnSystemPrompt } from '../prompts/learnPrompt.js';
import type { AgentAdapter, AgentTurnCallbacks, AgentTurnOptions, RunningAgentTurn } from './types.js';

/** 提取工具调用的目标摘要（如文件路径或检索关键字） */
function extractClaudeToolTarget(toolName: string, input: unknown): string | undefined {
  if (!input || typeof input !== 'object') {
    return undefined;
  }
  const obj = input as Record<string, unknown>;
  for (const key of ['file_path', 'path', 'pattern', 'command', 'url', 'query']) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.length > 80 ? `${val.slice(0, 77)}...` : val;
    }
  }
  return toolName;
}

function toPositiveInt(val: unknown): number | undefined {
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? Math.round(val) : undefined;
}

function toNonNegativeInt(val: unknown): number | undefined {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.round(val) : undefined;
}

/** 格式化 Token 数量用于压缩完成状态提示（如 162k / 1.0M） */
function formatShortTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}k`;
  }
  return String(tokens);
}

/** 计算单次请求口径的真实上下文占用：input + cache_read + cache_creation */
function computeClaudeContextTokens(usage: unknown): number | undefined {
  if (!usage || typeof usage !== 'object') {
    return undefined;
  }
  const u = usage as Record<string, unknown>;
  const input = toNonNegativeInt(u.input_tokens ?? u.inputTokens);
  const cacheRead = toNonNegativeInt(u.cache_read_input_tokens ?? u.cacheReadInputTokens);
  const cacheCreate = toNonNegativeInt(u.cache_creation_input_tokens ?? u.cacheCreationInputTokens);
  if (input === undefined && cacheRead === undefined && cacheCreate === undefined) {
    return undefined;
  }
  const total = (input ?? 0) + (cacheRead ?? 0) + (cacheCreate ?? 0);
  return total > 0 ? total : undefined;
}

/** 从 result.modelUsage 或事件顶层提取主模型的上下文窗口上限 */
function extractClaudeContextWindow(
  evt: Record<string, unknown>,
  preferredModel?: string,
): number | undefined {
  const modelUsage = evt.modelUsage ?? evt.model_usage;
  if (modelUsage && typeof modelUsage === 'object' && !Array.isArray(modelUsage)) {
    const entries = Object.entries(modelUsage as Record<string, unknown>);
    if (preferredModel) {
      const matched = entries.find(([name]) => name === preferredModel)?.[1];
      if (matched && typeof matched === 'object') {
        const matchedObj = matched as Record<string, unknown>;
        const matchedWindow = toPositiveInt(matchedObj.contextWindow ?? matchedObj.context_window);
        if (matchedWindow !== undefined) {
          return matchedWindow;
        }
      }
    }
    let maxWindow: number | undefined;
    for (const [, raw] of entries) {
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      const win = toPositiveInt(obj.contextWindow ?? obj.context_window);
      if (win !== undefined && (maxWindow === undefined || win > maxWindow)) {
        maxWindow = win;
      }
    }
    if (maxWindow !== undefined) {
      return maxWindow;
    }
  }
  return toPositiveInt(evt.contextWindow ?? evt.context_window);
}

/** 创建 Claude stream-json 单行事件处理器（独立封装以便单元测试边界事件） */
export function createClaudeEventProcessor(params: {
  isInterview: boolean;
  callbacks: AgentTurnCallbacks;
  finishOnce: (fn: () => void) => void;
}): (rawLine: string) => void {
  const { isInterview, callbacks, finishOnce } = params;
  let receivedStreamDelta = false;
  let sawAssistantText = false;
  let latestContextTokens: number | undefined;
  let latestContextWindow: number | undefined;
  let latestModel: string | undefined;
  const seenToolIds = new Set<string>();
  const activeToolBlocks = new Map<number, { id: string; name: string }>();

  return (rawLine: string) => {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      return;
    }

    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      // 忽略非 JSON 调试输出行，避免解析中断
      return;
    }

    if (typeof evt.session_id === 'string' && evt.session_id.length > 0) {
      callbacks.onExternalSessionId(evt.session_id);
    }

    const evtType = evt.type;

    if (evtType === 'system') {
      const subtype = evt.subtype;
      if (subtype === 'init') {
        if (typeof evt.model === 'string' && evt.model.length > 0) {
          latestModel = evt.model;
        }
        const initWindow = extractClaudeContextWindow(evt, latestModel);
        if (initWindow !== undefined) {
          latestContextWindow = initWindow;
        }
        return;
      }

      if (subtype === 'status') {
        if (evt.status === 'requesting') {
          callbacks.onStatus?.(
            'thinking',
            isInterview ? '面试官正在审题并结合项目构思问题' : '正在分析项目并构思讲解',
          );
          return;
        }
        // Claude Code 压缩期间会周期性重发 status=compacting，这里幂等刷新状态文案即可
        if (evt.status === 'compacting') {
          callbacks.onStatus?.('compacting', '上下文接近上限，正在自动压缩历史对话');
          return;
        }
        if (evt.compact_result === 'failed' || evt.compactResult === 'failed') {
          callbacks.onStatus?.('thinking', '自动压缩未生效，继续尝试响应');
          return;
        }
        return;
      }

      if (subtype === 'compact_boundary') {
        const rawMeta = evt.compact_metadata ?? evt.compactMetadata;
        const meta =
          rawMeta && typeof rawMeta === 'object' ? (rawMeta as Record<string, unknown>) : null;
        const trigger =
          meta?.trigger === 'manual' ? 'manual' : meta?.trigger === 'auto' ? 'auto' : undefined;
        const preTokens = toPositiveInt(meta?.pre_tokens ?? meta?.preTokens);
        const postTokens = toPositiveInt(meta?.post_tokens ?? meta?.postTokens);
        if (postTokens !== undefined) {
          latestContextTokens = postTokens;
        }
        const info: ContextCompactionInfo = { trigger, preTokens, postTokens };
        callbacks.onContextCompacted?.(info);

        const rangeText =
          preTokens !== undefined && postTokens !== undefined
            ? `（${formatShortTokens(preTokens)} → ${formatShortTokens(postTokens)}）`
            : preTokens !== undefined
              ? `（压缩前 ${formatShortTokens(preTokens)}）`
              : '';
        callbacks.onStatus?.('thinking', `上下文压缩完成${rangeText}，继续生成回复`);
        return;
      }
      return;
    }

    // 1. 逐 token 流式增量事件（--include-partial-messages）
    if (evtType === 'stream_event' && evt.event && typeof evt.event === 'object') {
      const inner = evt.event as Record<string, unknown>;
      const innerType = inner.type;

      if (innerType === 'message_start') {
        if (inner.message && typeof inner.message === 'object') {
          const msg = inner.message as Record<string, unknown>;
          if (typeof msg.model === 'string' && msg.model.length > 0) {
            latestModel = msg.model;
          }
          const ctxTokens = computeClaudeContextTokens(msg.usage);
          if (ctxTokens !== undefined) {
            latestContextTokens = ctxTokens;
          }
        }
        if (sawAssistantText) {
          // 连续多轮工具调用之间插入空行，避免前后两段讲解粘连
          callbacks.onTextDelta('\n\n');
        }
      } else if (
        innerType === 'content_block_start' &&
        inner.content_block &&
        typeof inner.content_block === 'object'
      ) {
        const block = inner.content_block as Record<string, unknown>;
        if (block.type === 'thinking') {
          callbacks.onStatus?.('thinking', '正在深度梳理思路');
        } else if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
          const idx = typeof inner.index === 'number' ? inner.index : -1;
          activeToolBlocks.set(idx, { id: block.id, name: block.name });
          seenToolIds.add(block.id);
          const target = extractClaudeToolTarget(block.name, block.input);
          callbacks.onStatus?.('reading', target ? `${block.name}: ${target}` : block.name);
          callbacks.onToolActivity({
            id: block.id,
            tool: block.name,
            target,
            status: 'running',
          });
        }
      } else if (innerType === 'content_block_delta' && inner.delta && typeof inner.delta === 'object') {
        const delta = inner.delta as Record<string, unknown>;
        if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text.length > 0) {
          if (!receivedStreamDelta) {
            callbacks.onStatus?.('writing');
          }
          receivedStreamDelta = true;
          sawAssistantText = true;
          callbacks.onTextDelta(delta.text);
        }
      } else if (innerType === 'content_block_stop' && typeof inner.index === 'number') {
        activeToolBlocks.delete(inner.index);
      }
      return;
    }

    // 2. 完整 assistant 消息块（补齐单次请求上下文快照、工具参数摘要，或在未收到增量时兜底输出文本）
    if (evtType === 'assistant' && evt.message && typeof evt.message === 'object') {
      const msg = evt.message as Record<string, unknown>;
      if (typeof msg.model === 'string' && msg.model.length > 0) {
        latestModel = msg.model;
      }
      const ctxTokens = computeClaudeContextTokens(msg.usage);
      if (ctxTokens !== undefined) {
        latestContextTokens = ctxTokens;
      }
      if (Array.isArray(msg.content)) {
        for (const item of msg.content) {
          if (!item || typeof item !== 'object') continue;
          const block = item as Record<string, unknown>;
          if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
            seenToolIds.add(block.id);
            callbacks.onToolActivity({
              id: block.id,
              tool: block.name,
              target: extractClaudeToolTarget(block.name, block.input),
              status: 'running',
            });
          } else if (
            block.type === 'text' &&
            typeof block.text === 'string' &&
            block.text.length > 0 &&
            !receivedStreamDelta
          ) {
            sawAssistantText = true;
            callbacks.onTextDelta(block.text);
          }
        }
      }
      return;
    }

    // 3. 工具执行结果事件：将对应工具标记为已完成
    if (evtType === 'user' && evt.message && typeof evt.message === 'object') {
      const msg = evt.message as Record<string, unknown>;
      if (Array.isArray(msg.content)) {
        for (const item of msg.content) {
          if (!item || typeof item !== 'object') continue;
          const block = item as Record<string, unknown>;
          if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
            if (seenToolIds.has(block.tool_use_id)) {
              callbacks.onToolActivity({
                id: block.tool_use_id,
                tool: 'Tool',
                status: 'done',
              });
            }
          }
        }
      }
      return;
    }

    // 4. 最终结果事件：优先使用最后一次 assistant 请求的上下文快照，避免将多轮工具累计用量误判为窗口占用
    if (evtType === 'result') {
      if (evt.is_error === true) {
        const msg = typeof evt.result === 'string' && evt.result ? evt.result : 'Claude Code 执行返回错误';
        finishOnce(() => callbacks.onError('CLAUDE_RESULT_ERROR', msg));
        return;
      }
      if (!sawAssistantText && typeof evt.result === 'string' && evt.result.length > 0) {
        callbacks.onTextDelta(evt.result);
      }
      const usageObj = evt.usage && typeof evt.usage === 'object' ? (evt.usage as Record<string, unknown>) : null;
      const resultWindow = extractClaudeContextWindow(evt, latestModel);
      if (resultWindow !== undefined) {
        latestContextWindow = resultWindow;
      }
      const inputTokens = toNonNegativeInt(usageObj?.input_tokens);
      const outputTokens = toNonNegativeInt(usageObj?.output_tokens);
      const contextTokens = latestContextTokens ?? computeClaudeContextTokens(usageObj);
      const contextWindow = latestContextWindow;
      const hasUsage =
        inputTokens !== undefined ||
        outputTokens !== undefined ||
        contextTokens !== undefined ||
        contextWindow !== undefined;
      const usage: AgentUsage | undefined = hasUsage
        ? { inputTokens, outputTokens, contextTokens, contextWindow }
        : undefined;
      finishOnce(() => callbacks.onComplete(usage));
    }
  };
}

/** Claude Code CLI 适配器实现 */
export class ClaudeCliAdapter implements AgentAdapter {
  readonly engine = 'claude' as const;

  runTurn(options: AgentTurnOptions): RunningAgentTurn {
    const isInterview = options.sessionMode === 'interview' && options.interviewConfig !== null;
    const systemPrompt = isInterview
      ? buildInterviewSystemPrompt(options.interviewConfig!)
      : buildLearnSystemPrompt(options.learningStyle);

    const args: string[] = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--append-system-prompt',
      systemPrompt,
    ];

    if (options.readOnly) {
      // 只读学习模式：自动拒绝未授权调用，并显式禁止写入与命令行修改工具
      args.push(
        '--permission-mode',
        'dontAsk',
        '--allowedTools',
        'Read,Glob,Grep',
        '--disallowedTools',
        'Edit,Write,NotebookEdit,Bash',
      );
    } else {
      args.push('--permission-mode', 'acceptEdits');
    }

    if (options.externalSessionId) {
      args.push('--resume', options.externalSessionId);
    }

    const child = spawn('claude', args, {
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

    const handleJsonLine = createClaudeEventProcessor({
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
        finishOnce(() => options.callbacks.onError('CLAUDE_SPAWN_ERROR', `无法启动 claude CLI：${err.message}`));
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
          finishOnce(() => options.callbacks.onError('CLAUDE_EXIT_ERROR', `Claude Code 异常退出：${detail}`));
        } else {
          finishOnce(() => options.callbacks.onComplete());
        }
        resolve();
      });
    });

    // 通过标准输入发送用户提问，避免长文本与特殊字符受命令行参数限制
    child.stdin.end(options.prompt, 'utf8');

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
