/**
 * 本机命令行工具环境检测服务。
 * 用于启动前和设置页实时探测 git / gh / claude / codex 是否已安装及版本信息。
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { EnvCheckResult, EnvToolStatus } from '@codelearn/shared';

const execFileAsync = promisify(execFile);

const TOOL_HINTS: Record<EnvToolStatus['name'], string> = {
  git: '请先安装 Git 并确保 git 命令在 PATH 中可用。',
  gh: '可选工具：安装并运行 gh auth login 后可直接复用本机 GitHub 登录态。',
  claude: '请先安装 Claude Code CLI（npm i -g @anthropic-ai/claude-code）并完成登录。',
  codex: '请先安装 OpenAI Codex CLI（npm i -g @openai/codex）并完成登录。',
};

/** 探测单个命令的可执行性与版本号 */
async function probeTool(name: EnvToolStatus['name']): Promise<EnvToolStatus> {
  try {
    const { stdout, stderr } = await execFileAsync(name, ['--version'], {
      timeout: 5000,
    });
    const firstLine = (stdout || stderr).split(/\r?\n/).find((line) => line.trim().length > 0)?.trim() ?? '已安装';
    return {
      name,
      available: true,
      version: firstLine,
      hint: null,
    };
  } catch {
    return {
      name,
      available: false,
      version: null,
      hint: TOOL_HINTS[name],
    };
  }
}

/** 并行检测所有相关本机 CLI 工具 */
export async function checkLocalEnvironment(): Promise<EnvCheckResult> {
  const [git, gh, claude, codex] = await Promise.all([
    probeTool('git'),
    probeTool('gh'),
    probeTool('claude'),
    probeTool('codex'),
  ]);

  return {
    checkedAt: new Date().toISOString(),
    tools: { git, gh, claude, codex },
  };
}
