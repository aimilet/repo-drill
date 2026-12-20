/**
 * Claude Code 纯 CLI 直连适配器。
 * 通过 `claude -p --output-format stream-json --verbose --include-partial-messages` 执行单轮推理，
 * 使用 `--resume` 延续会话并在默认只读模式下显式禁用写文件与 Bash 工具。
 */

import { spawn } from 'node:child_process';
import { buildInterviewSystemPrompt } from '../prompts/interviewPrompt.js';
import { buildLearnSystemPrompt } from '../prompts/learnPrompt.js';
import type { AgentAdapter, AgentTurnOptions, RunningAgentTurn } from './types.js';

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
    let receivedStreamDelta = false;
    let sawAssistantText = false;
    let stdoutBuffer = '';
    const stderrLines: string[] = [];
    const seenToolIds = new Set<string>();
    const activeToolBlocks = new Map<number, { id: string; name: string }>();

    const finishOnce = (fn: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      fn();
    };

    const handleJsonLine = (rawLine: string) => {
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
        options.callbacks.onExternalSessionId(evt.session_id);
      }

      const evtType = evt.type;

      if (evtType === 'system' && evt.subtype === 'status' && evt.status === 'requesting') {
        options.callbacks.onStatus?.(
          'thinking',
          isInterview ? '面试官正在审题并结合项目构思问题' : '正在分析项目并构思讲解',
        );
        return;
      }

      // 1. 逐 token 流式增量事件（--include-partial-messages）
      if (evtType === 'stream_event' && evt.event && typeof evt.event === 'object') {
        const inner = evt.event as Record<string, unknown>;
        const innerType = inner.type;

        if (innerType === 'message_start' && sawAssistantText) {
          // 连续多轮工具调用之间插入空行，避免前后两段讲解粘连
          options.callbacks.onTextDelta('\n\n');
        } else if (
          innerType === 'content_block_start' &&
          inner.content_block &&
          typeof inner.content_block === 'object'
        ) {
          const block = inner.content_block as Record<string, unknown>;
          if (block.type === 'thinking') {
            options.callbacks.onStatus?.('thinking', '正在深度梳理思路');
          } else if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
            const idx = typeof inner.index === 'number' ? inner.index : -1;
            activeToolBlocks.set(idx, { id: block.id, name: block.name });
            seenToolIds.add(block.id);
            const target = extractClaudeToolTarget(block.name, block.input);
            options.callbacks.onStatus?.('reading', target ? `${block.name}: ${target}` : block.name);
            options.callbacks.onToolActivity({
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
              options.callbacks.onStatus?.('writing');
            }
            receivedStreamDelta = true;
            sawAssistantText = true;
            options.callbacks.onTextDelta(delta.text);
          }
        } else if (innerType === 'content_block_stop' && typeof inner.index === 'number') {
          activeToolBlocks.delete(inner.index);
        }
        return;
      }

      // 2. 完整 assistant 消息块（补齐工具参数摘要，或在未收到增量时兜底输出文本）
      if (evtType === 'assistant' && evt.message && typeof evt.message === 'object') {
        const msg = evt.message as Record<string, unknown>;
        if (Array.isArray(msg.content)) {
          for (const item of msg.content) {
            if (!item || typeof item !== 'object') continue;
            const block = item as Record<string, unknown>;
            if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
              seenToolIds.add(block.id);
              options.callbacks.onToolActivity({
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
              options.callbacks.onTextDelta(block.text);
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
                options.callbacks.onToolActivity({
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

      // 4. 最终结果事件
      if (evtType === 'result') {
        if (evt.is_error === true) {
          const msg = typeof evt.result === 'string' && evt.result ? evt.result : 'Claude Code 执行返回错误';
          finishOnce(() => options.callbacks.onError('CLAUDE_RESULT_ERROR', msg));
          return;
        }
        if (!sawAssistantText && typeof evt.result === 'string' && evt.result.length > 0) {
          options.callbacks.onTextDelta(evt.result);
        }
        const usageObj = evt.usage && typeof evt.usage === 'object' ? (evt.usage as Record<string, unknown>) : null;
        const usage = usageObj
          ? {
              inputTokens: typeof usageObj.input_tokens === 'number' ? usageObj.input_tokens : undefined,
              outputTokens: typeof usageObj.output_tokens === 'number' ? usageObj.output_tokens : undefined,
            }
          : undefined;
        finishOnce(() => options.callbacks.onComplete(usage));
      }
    };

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
