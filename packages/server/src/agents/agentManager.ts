/**
 * 活跃 CLI 子进程与适配器注册管理器。
 * 负责按引擎路由请求、限制同一会话并发执行，以及在断连或进程退出时统一清理子进程。
 */

import type { AgentEngine } from '@codelearn/shared';
import { ClaudeCliAdapter } from './claudeAdapter.js';
import { CodexCliAdapter } from './codexAdapter.js';
import type { AgentAdapter, AgentTurnOptions, RunningAgentTurn } from './types.js';

export class AgentManager {
  private readonly adapters: Record<AgentEngine, AgentAdapter>;
  private readonly activeTurns = new Map<string, RunningAgentTurn>();

  constructor(adapters?: Partial<Record<AgentEngine, AgentAdapter>>) {
    this.adapters = {
      claude: adapters?.claude ?? new ClaudeCliAdapter(),
      codex: adapters?.codex ?? new CodexCliAdapter(),
    };
  }

  /** 启动指定会话的单轮推理并登记活跃子进程 */
  startTurn(sessionId: string, engine: AgentEngine, options: AgentTurnOptions): RunningAgentTurn {
    if (this.activeTurns.has(sessionId)) {
      throw new Error('当前会话正在生成回复，请等待完成或先点击停止');
    }

    const adapter = this.adapters[engine];
    const running = adapter.runTurn(options);
    this.activeTurns.set(sessionId, running);

    void running.done.finally(() => {
      if (this.activeTurns.get(sessionId) === running) {
        this.activeTurns.delete(sessionId);
      }
    });

    return running;
  }

  /** 中断指定会话正在运行的 CLI 子进程 */
  abort(sessionId: string): boolean {
    const active = this.activeTurns.get(sessionId);
    if (!active) {
      return false;
    }
    active.abort();
    return true;
  }

  /** 服务退出时终止全部存活的 CLI 子进程，避免僵尸进程滞留 */
  abortAll(): void {
    for (const active of this.activeTurns.values()) {
      active.abort();
    }
    this.activeTurns.clear();
  }
}
