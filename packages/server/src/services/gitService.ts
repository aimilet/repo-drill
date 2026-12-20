/**
 * Git 与 GitHub 仓库管理服务。
 * 负责解析校验 GitHub URL、安全克隆仓库（基于临时 GIT_ASKPASS）、读取分支/Tag、切分支与同步更新。
 */

import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { GitRefsDTO } from '@codelearn/shared';
import { listQuickRootDirectories, normalizeUserPath, type QuickRootDir } from './pathUtils.js';

const execFileAsync = promisify(execFile);

const OWNER_REPO_SEGMENT = /^[A-Za-z0-9._-]+$/;
const SAFE_GIT_REF = /^[A-Za-z0-9._/+-]+$/;

export interface ParsedGithubRepo {
  owner: string;
  repo: string;
  httpsUrl: string;
  cloneUrl: string;
  protocol: 'https' | 'ssh';
}

export interface LocalGitInfo {
  isGitRepo: boolean;
  repoUrl: string | null;
  defaultBranch: string | null;
  currentRef: string | null;
}

/**
 * 严格校验并标准化 GitHub 仓库输入。
 * 仅允许 `owner/repo`、`https://github.com/owner/repo(.git)` 或 `git@github.com:owner/repo(.git)`。
 */
export function parseGithubRepoInput(rawInput: string): ParsedGithubRepo {
  const trimmed = rawInput.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('GitHub 仓库地址不能为空');
  }

  let owner = '';
  let repo = '';
  let protocol: 'https' | 'ssh' = 'https';

  const sshMatch = /^git@github\.com:([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/.exec(trimmed);
  const httpsMatch = /^https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/.exec(trimmed);
  const shortMatch = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/.exec(trimmed);

  if (sshMatch) {
    [, owner, repo] = sshMatch;
    protocol = 'ssh';
  } else if (httpsMatch) {
    [, owner, repo] = httpsMatch;
    protocol = 'https';
  } else if (shortMatch) {
    [, owner, repo] = shortMatch;
    protocol = 'https';
  } else {
    throw new Error('仅支持 GitHub 仓库格式（如 owner/repo、https://github.com/owner/repo 或 git@github.com:owner/repo.git）');
  }

  if (
    !OWNER_REPO_SEGMENT.test(owner) ||
    !OWNER_REPO_SEGMENT.test(repo) ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..'
  ) {
    throw new Error('仓库 owner 或名称包含非法字符');
  }

  const httpsUrl = `https://github.com/${owner}/${repo}.git`;
  const cloneUrl = protocol === 'ssh' ? `git@github.com:${owner}/${repo}.git` : httpsUrl;

  return { owner, repo, httpsUrl, cloneUrl, protocol };
}

/** 校验分支名/Tag 名，防止以 `-` 开头引发 Git 参数注入 */
export function assertSafeGitRef(ref: string): string {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith('-') || trimmed.includes('..') || !SAFE_GIT_REF.test(trimmed)) {
    throw new Error(`非法的 Git 引用名称：${ref}`);
  }
  return trimmed;
}

/** 探测本地目录是否为 Git 仓库并提取分支、Commit 与远端信息 */
export async function inspectLocalGitInfo(localPath: string): Promise<LocalGitInfo> {
  try {
    await execFileAsync('git', ['-C', localPath, 'rev-parse', '--is-inside-work-tree'], {
      timeout: 4000,
    });
  } catch {
    return { isGitRepo: false, repoUrl: null, defaultBranch: null, currentRef: null };
  }

  const runGit = async (args: string[]): Promise<string | null> => {
    try {
      const { stdout } = await execFileAsync('git', ['-C', localPath, ...args], { timeout: 4000 });
      const val = stdout.trim();
      return val.length > 0 ? val : null;
    } catch {
      return null;
    }
  };

  const [branch, shortSha, repoUrl, originHead] = await Promise.all([
    runGit(['symbolic-ref', '--short', 'HEAD']),
    runGit(['rev-parse', '--short', 'HEAD']),
    runGit(['remote', 'get-url', 'origin']),
    runGit(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']),
  ]);

  const currentRef = branch ? (shortSha ? `${branch} @ ${shortSha}` : branch) : shortSha;
  const defaultBranch = originHead ? originHead.replace(/^origin\//, '') : branch;

  return {
    isGitRepo: true,
    repoUrl,
    defaultBranch,
    currentRef,
  };
}

/**
 * 为 HTTPS Git 命令创建一次性 GIT_ASKPASS 脚本，确保 Token 不进入命令行参数或 .git/config。
 */
async function withTempAskPass<T>(
  token: string | null,
  runner: (extraEnv: NodeJS.ProcessEnv) => Promise<T>,
): Promise<T> {
  if (!token) {
    return runner({ GIT_TERMINAL_PROMPT: '0' });
  }

  const scriptPath = path.join(os.tmpdir(), `codelearn-askpass-${crypto.randomBytes(8).toString('hex')}.sh`);
  const scriptContent = [
    '#!/bin/sh',
    'case "$1" in',
    '  *Username*) printf "%s\\n" "x-access-token" ;;',
    '  *Password*) printf "%s\\n" "$CODELEARN_GIT_TOKEN" ;;',
    '  *) printf "\\n" ;;',
    'esac',
    '',
  ].join('\n');

  fs.writeFileSync(scriptPath, scriptContent, { encoding: 'utf8', mode: 0o700 });
  try {
    return await runner({
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: scriptPath,
      CODELEARN_GIT_TOKEN: token,
    });
  } finally {
    try {
      fs.unlinkSync(scriptPath);
    } catch {
      // 忽略清理已删除临时文件的异常
    }
  }
}

/**
 * 将 GitHub 仓库浅克隆到本地工作根目录，并实时回调克隆进度。
 * 若目标目录已存在且为同一仓库，则直接复用已有目录避免重复覆盖用户数据。
 */
export async function cloneGithubRepository(options: {
  repoInput: string;
  workspaceRoot: string;
  token: string | null;
  branch?: string;
  onProgress?: (stage: string, message: string) => void;
}): Promise<{ localPath: string; parsed: ParsedGithubRepo; gitInfo: LocalGitInfo; reused: boolean }> {
  const parsed = parseGithubRepoInput(options.repoInput);
  const rootDir = normalizeUserPath(options.workspaceRoot);
  const targetDir = path.resolve(rootDir, parsed.owner, parsed.repo);

  // 确保目标目录严格落在工作根目录之下
  if (!targetDir.startsWith(rootDir + path.sep)) {
    throw new Error('克隆目标路径越界');
  }

  fs.mkdirSync(path.dirname(targetDir), { recursive: true });

  if (fs.existsSync(targetDir)) {
    const entries = fs.readdirSync(targetDir);
    if (entries.length > 0) {
      const existingGit = await inspectLocalGitInfo(targetDir);
      if (existingGit.isGitRepo) {
        options.onProgress?.('reuse', `目录已存在，直接复用本地仓库：${targetDir}`);
        return { localPath: targetDir, parsed, gitInfo: existingGit, reused: true };
      }
      throw new Error(`目标目录已存在且非空（非 Git 仓库）：${targetDir}`);
    }
  }

  const args = ['clone', '--depth', '1', '--progress'];
  if (options.branch && options.branch.trim().length > 0) {
    args.push('--branch', assertSafeGitRef(options.branch));
  }
  const cloneUrl = options.token && parsed.protocol === 'https' ? parsed.httpsUrl : parsed.cloneUrl;
  args.push('--', cloneUrl, targetDir);

  options.onProgress?.('cloning', `正在克隆 ${parsed.owner}/${parsed.repo} 到 ${targetDir}`);

  await withTempAskPass(parsed.protocol === 'https' ? options.token : null, async (extraEnv) => {
    await new Promise<void>((resolve, reject) => {
      const child = spawn('git', args, {
        shell: false,
        env: { ...process.env, ...extraEnv },
      });

      const stderrLines: string[] = [];
      const handleChunk = (buf: Buffer) => {
        const text = buf.toString('utf8');
        const lines = text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
        for (const line of lines) {
          stderrLines.push(line);
          if (stderrLines.length > 20) {
            stderrLines.shift();
          }
          options.onProgress?.('cloning', line);
        }
      };

      child.stderr.on('data', handleChunk);
      child.stdout.on('data', handleChunk);
      child.on('error', (err) => reject(new Error(`无法启动 git：${err.message}`)));
      child.on('close', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`git clone 失败（退出码 ${code}）：${stderrLines.slice(-3).join(' | ')}`));
        }
      });
    });
  });

  const gitInfo = await inspectLocalGitInfo(targetDir);
  return { localPath: targetDir, parsed, gitInfo, reused: false };
}

/** 获取本地 Git 仓库的分支与 Tag 列表 */
export async function listGitRefs(localPath: string): Promise<GitRefsDTO> {
  const info = await inspectLocalGitInfo(localPath);
  if (!info.isGitRepo) {
    return { currentRef: null, branches: [], tags: [] };
  }

  const runLines = async (args: string[]): Promise<string[]> => {
    try {
      const { stdout } = await execFileAsync('git', ['-C', localPath, ...args], { timeout: 5000 });
      return stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.endsWith('/HEAD'));
    } catch {
      return [];
    }
  };

  const [localBranches, remoteBranches, tags] = await Promise.all([
    runLines(['for-each-ref', '--format=%(refname:short)', 'refs/heads']),
    runLines(['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin']),
    runLines(['tag', '--sort=-creatordate']),
  ]);

  const branchSet = new Set<string>(localBranches);
  for (const rb of remoteBranches) {
    branchSet.add(rb.replace(/^origin\//, ''));
  }

  return {
    currentRef: info.currentRef,
    branches: Array.from(branchSet).sort(),
    tags: tags.slice(0, 100),
  };
}

/** 切换分支或 Tag（浅克隆仓库自动按需 fetch 目标引用） */
export async function checkoutGitRef(
  localPath: string,
  ref: string,
  token: string | null,
): Promise<LocalGitInfo> {
  const safeRef = assertSafeGitRef(ref);
  await withTempAskPass(token, async (extraEnv) => {
    try {
      await execFileAsync('git', ['-C', localPath, 'checkout', safeRef], {
        env: { ...process.env, ...extraEnv },
        timeout: 15000,
      });
    } catch {
      // 浅克隆情况下本地可能尚无该远端分支/Tag，按需拉取后再切
      await execFileAsync('git', ['-C', localPath, 'fetch', '--depth', '1', 'origin', safeRef], {
        env: { ...process.env, ...extraEnv },
        timeout: 30000,
      });
      await execFileAsync('git', ['-C', localPath, 'checkout', 'FETCH_HEAD'], {
        env: { ...process.env, ...extraEnv },
        timeout: 15000,
      });
    }
  });
  return inspectLocalGitInfo(localPath);
}

/** 拉取当前分支最新提交 */
export async function pullGitRepo(localPath: string, token: string | null): Promise<LocalGitInfo> {
  await withTempAskPass(token, async (extraEnv) => {
    await execFileAsync('git', ['-C', localPath, 'pull', '--ff-only'], {
      env: { ...process.env, ...extraEnv },
      timeout: 30000,
    });
  });
  return inspectLocalGitInfo(localPath);
}

/** 供前端目录选择器使用的本机目录浏览函数（自动识别 Windows 路径并返回快捷盘符列表） */
export function browseLocalDirectories(rawDir?: string): {
  currentPath: string;
  parentPath: string | null;
  quickRoots: QuickRootDir[];
  directories: Array<{ name: string; path: string }>;
} {
  const target = rawDir && rawDir.trim().length > 0 ? normalizeUserPath(rawDir) : os.homedir();
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    throw new Error(`目录不存在或不可访问：${target}`);
  }

  const entries = fs.readdirSync(target, { withFileTypes: true });
  const directories = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => ({
      name: entry.name,
      path: path.join(target, entry.name),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const parent = path.dirname(target);
  return {
    currentPath: target,
    parentPath: parent !== target ? parent : null,
    quickRoots: listQuickRootDirectories(),
    directories,
  };
}
