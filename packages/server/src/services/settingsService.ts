/**
 * 应用全局配置与 GitHub 凭据管理服务。
 * 负责读写默认克隆工作目录、默认引擎及只读策略，并将 PAT 隔离存放在 0600 权限文件中。
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AgentEngine, AppSettingsDTO, GithubAuthMode, LearningStyle } from '@codelearn/shared';
import type { AppDatabase } from '../db/database.js';
import { normalizeUserPath } from './pathUtils.js';

const execFileAsync = promisify(execFile);

export interface UpdateSettingsInput {
  workspaceRoot?: string;
  defaultEngine?: AgentEngine;
  defaultReadOnly?: boolean;
  defaultLearningStyle?: LearningStyle;
  githubAuthMode?: GithubAuthMode;
  githubPat?: string | null;
}

/** 构造脱敏预览文本，避免在接口或日志中暴露完整 Token */
function maskPat(token: string | null): string | null {
  if (!token) {
    return null;
  }
  const trimmed = token.trim();
  if (trimmed.length <= 8) {
    return '••••••••';
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/** 兼容导出：按当前环境标准化用户路径（含 ~ 与 WSL Windows 盘符转换） */
export function expandHomeDir(inputPath: string): string {
  return normalizeUserPath(inputPath);
}

/** 配置与凭据服务 */
export class SettingsService {
  private readonly db: AppDatabase;
  private readonly patFilePath: string;

  constructor(db: AppDatabase, dataDir: string) {
    this.db = db;
    this.patFilePath = path.join(dataDir, '.github_pat');
  }

  /** 读取单条配置值 */
  private getRaw(key: string): string | null {
    const row = this.db.queryOne<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
    return row ? row.value : null;
  }

  /** 写入单条配置值 */
  private setRaw(key: string, value: string): void {
    this.db.execute(
      'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, value],
    );
  }

  /** 读取隔离存储的本地 PAT（仅限服务端内部使用，禁止回传前端） */
  private readStoredPat(): string | null {
    if (!fs.existsSync(this.patFilePath)) {
      return null;
    }
    const content = fs.readFileSync(this.patFilePath, 'utf8').trim();
    return content.length > 0 ? content : null;
  }

  /** 以 0600 权限保存或清理本地 PAT 文件 */
  private writeStoredPat(token: string | null): void {
    if (!token || token.trim().length === 0) {
      if (fs.existsSync(this.patFilePath)) {
        fs.unlinkSync(this.patFilePath);
      }
      return;
    }
    fs.mkdirSync(path.dirname(this.patFilePath), { recursive: true });
    fs.writeFileSync(this.patFilePath, token.trim(), { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(this.patFilePath, 0o600);
    } catch {
      // Windows 挂载盘不支持 POSIX chmod 时忽略权限位设置，保持文件正常写入
    }
  }

  /** 获取当前完整设置（PAT 自动脱敏） */
  getSettings(): AppSettingsDTO {
    const defaultWorkspace = path.join(os.homedir(), 'codelearn-workspaces');
    const workspaceRoot = this.getRaw('workspaceRoot') ?? defaultWorkspace;
    const rawEngine = this.getRaw('defaultEngine');
    const defaultEngine: AgentEngine = rawEngine === 'codex' ? 'codex' : 'claude';
    const defaultReadOnly = this.getRaw('defaultReadOnly') !== 'false';
    const rawStyle = this.getRaw('defaultLearningStyle');
    const defaultLearningStyle: LearningStyle =
      rawStyle === 'architecture' || rawStyle === 'code' ? rawStyle : 'plain';
    const rawAuth = this.getRaw('githubAuthMode');
    const githubAuthMode: GithubAuthMode =
      rawAuth === 'gh' || rawAuth === 'pat' || rawAuth === 'none' ? rawAuth : 'auto';
    const pat = this.readStoredPat();

    return {
      workspaceRoot,
      defaultEngine,
      defaultReadOnly,
      defaultLearningStyle,
      githubAuthMode,
      hasGithubPat: pat !== null,
      githubPatPreview: maskPat(pat),
    };
  }

  /** 更新应用设置 */
  updateSettings(input: UpdateSettingsInput): AppSettingsDTO {
    if (input.workspaceRoot !== undefined) {
      const normalized = normalizeUserPath(input.workspaceRoot);
      if (normalized) {
        this.setRaw('workspaceRoot', normalized);
      }
    }
    if (input.defaultEngine !== undefined) {
      this.setRaw('defaultEngine', input.defaultEngine);
    }
    if (input.defaultReadOnly !== undefined) {
      this.setRaw('defaultReadOnly', input.defaultReadOnly ? 'true' : 'false');
    }
    if (input.defaultLearningStyle !== undefined) {
      this.setRaw('defaultLearningStyle', input.defaultLearningStyle);
    }
    if (input.githubAuthMode !== undefined) {
      this.setRaw('githubAuthMode', input.githubAuthMode);
    }
    if (input.githubPat !== undefined) {
      this.writeStoredPat(input.githubPat);
    }
    return this.getSettings();
  }

  /**
   * 按配置的鉴权策略解析当前有效的 GitHub Token。
   * 优先级（auto 模式）：本机 `gh auth token` -> 本地存储 PAT -> 无凭据（公开仓库直连）。
   */
  async resolveGithubToken(): Promise<string | null> {
    const settings = this.getSettings();
    if (settings.githubAuthMode === 'none') {
      return null;
    }

    if (settings.githubAuthMode === 'gh' || settings.githubAuthMode === 'auto') {
      const ghToken = await this.readGhCliToken();
      if (ghToken) {
        return ghToken;
      }
      if (settings.githubAuthMode === 'gh') {
        return null;
      }
    }

    return this.readStoredPat();
  }

  /** 尝试从本机已登录的 GitHub CLI 读取 Token */
  private async readGhCliToken(): Promise<string | null> {
    try {
      const { stdout } = await execFileAsync('gh', ['auth', 'token'], { timeout: 3000 });
      const token = stdout.trim();
      return token.length > 0 ? token : null;
    } catch {
      return null;
    }
  }
}
