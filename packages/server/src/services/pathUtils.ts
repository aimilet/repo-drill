/**
 * 跨平台用户输入路径标准化与 WSL 盘符探测工具。
 * 解决在 WSL2 环境下粘贴 Windows 路径（如 D:\projects\demo 或带引号的复制路径）无法识别的问题。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface QuickRootDir {
  label: string;
  path: string;
}

/** 去除 Windows 资源管理器“复制文件地址”常附带的首尾成对引号 */
function stripWrappingQuotes(input: string): string {
  const trimmed = input.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * 将用户输入的路径转换为当前运行环境可直接访问的绝对路径：
 * - 自动去除首尾引号
 * - 展开 `~` 与 `~/...`
 * - 在 Linux/WSL 下将 `D:\foo\bar` / `D:/foo/bar` 转为 `/mnt/d/foo/bar`
 * - 在 Linux/WSL 下将 `\\wsl.localhost\<distro>\home\...` 或 `\\wsl$\<distro>\...` 转为 `/home/...`
 */
export function normalizeUserPath(
  rawInput: string,
  platform: NodeJS.Platform = process.platform,
  mntRoot = '/mnt',
): string {
  let cleaned = stripWrappingQuotes(rawInput);
  if (!cleaned) {
    return '';
  }

  if (cleaned === '~') {
    return os.homedir();
  }
  if (cleaned.startsWith('~/') || cleaned.startsWith('~\\')) {
    return path.resolve(path.join(os.homedir(), cleaned.slice(2).replace(/\\/g, '/')));
  }

  if (platform === 'linux') {
    // 识别 WSL UNC 路径：\\wsl.localhost\Ubuntu\home\dev\proj 或 \\wsl$\Ubuntu\...
    const wslUncMatch = /^\\\\(?:wsl\.localhost|wsl\$)\\[^\\]+(?:\\(.*))?$/i.exec(cleaned);
    if (wslUncMatch) {
      const rest = (wslUncMatch[1] ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
      return rest ? `/${rest}` : '/';
    }

    // 识别 Windows 盘符路径：D:\projects\demo、D:/projects/demo、D:
    const winDriveMatch = /^([A-Za-z]):(?:[\\/](.*))?$/.exec(cleaned);
    if (winDriveMatch) {
      const drive = winDriveMatch[1].toLowerCase();
      const rest = (winDriveMatch[2] ?? '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
      const base = path.posix.join(mntRoot, drive);
      return rest ? path.posix.join(base, rest) : base;
    }

    cleaned = cleaned.replace(/\\/g, '/');
  }

  return path.resolve(cleaned);
}

/** 探测本机可用的快捷根目录（主目录 + WSL 下已挂载的 Windows 盘符如 C:/D:） */
export function listQuickRootDirectories(
  platform: NodeJS.Platform = process.platform,
  mntRoot = '/mnt',
): QuickRootDir[] {
  const roots: QuickRootDir[] = [{ label: '主目录 (~)', path: os.homedir() }];

  if (platform === 'linux' && fs.existsSync(mntRoot)) {
    try {
      const entries = fs.readdirSync(mntRoot, { withFileTypes: true });
      const drives = entries
        .filter((e) => e.isDirectory() && /^[a-z]$/.test(e.name))
        .map((e) => ({
          label: `${e.name.toUpperCase()}: 盘`,
          path: path.posix.join(mntRoot, e.name),
        }))
        .sort((a, b) => a.label.localeCompare(b.label));
      roots.push(...drives);
    } catch {
      // 无权读取 /mnt 时静默退回仅主目录
    }
  }

  return roots;
}
