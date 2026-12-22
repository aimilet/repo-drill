/**
 * 项目源码只读浏览与文件检索服务。
 * 提供防路径穿越校验、高频大目录过滤、单层懒加载文件树、限长只读文件读取及 @文件 模糊检索。
 */

import fs from 'node:fs';
import path from 'node:path';
import type { FileContentDTO, FileTreeNode } from '@codelearn/shared';
import { normalizeUserPath } from './pathUtils.js';

/** 默认忽略的高频构建/依赖目录，避免大仓库拖慢浏览 */
const IGNORED_DIRECTORIES = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'target',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '__pycache__',
  '.venv',
  'venv',
  'coverage',
  '.turbo',
  '.cache',
]);

/** 单次文件读取上限（1MB），超出则截断提示 */
const MAX_READ_BYTES = 1024 * 1024;

/** 目录扫描最大深度与最多访问文件数（兼顾 Java 深层包目录与大仓库性能） */
const MAX_SCAN_DEPTH = 16;
const MAX_SCAN_FILES = 12000;

/** 根据文件扩展名映射 Shiki 高亮语言标识 */
function detectLanguage(filePath: string): string {
  const base = path.basename(filePath).toLowerCase();
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile') return 'makefile';

  const ext = path.extname(base).slice(1);
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'tsx',
    js: 'javascript',
    jsx: 'jsx',
    mjs: 'javascript',
    cjs: 'javascript',
    json: 'json',
    md: 'markdown',
    mdx: 'mdx',
    css: 'css',
    scss: 'scss',
    less: 'less',
    html: 'html',
    xml: 'xml',
    svg: 'xml',
    py: 'python',
    go: 'go',
    rs: 'rust',
    java: 'java',
    kt: 'kotlin',
    c: 'c',
    h: 'c',
    cpp: 'cpp',
    hpp: 'cpp',
    cs: 'csharp',
    rb: 'ruby',
    php: 'php',
    sh: 'bash',
    bash: 'bash',
    zsh: 'bash',
    yaml: 'yaml',
    yml: 'yaml',
    toml: 'toml',
    sql: 'sql',
    vue: 'vue',
    svelte: 'svelte',
    graphql: 'graphql',
    prisma: 'prisma',
  };
  return map[ext] ?? 'text';
}

/**
 * 校验相对路径是否严格位于项目真实根目录内部，拦截 `../` 与符号链接越界读取。
 */
export function resolveSafeProjectPath(projectRoot: string, relativePath = ''): string {
  const canonicalRoot = fs.realpathSync(projectRoot);
  const cleaned = relativePath.replace(/^[/\\]+/, '');
  const candidate = path.resolve(canonicalRoot, cleaned);

  if (candidate !== canonicalRoot && !candidate.startsWith(canonicalRoot + path.sep)) {
    throw new Error('路径越界：拒绝访问项目根目录之外的文件');
  }

  if (!fs.existsSync(candidate)) {
    throw new Error(`路径不存在：${relativePath || '.'}`);
  }

  const canonicalTarget = fs.realpathSync(candidate);
  if (canonicalTarget !== canonicalRoot && !canonicalTarget.startsWith(canonicalRoot + path.sep)) {
    throw new Error('路径越界：符号链接指向项目根目录之外');
  }

  return canonicalTarget;
}

/** 按层懒加载项目目录树 */
export function listProjectTree(projectRoot: string, relativeDir = ''): FileTreeNode[] {
  const canonicalRoot = fs.realpathSync(projectRoot);
  const targetDir = resolveSafeProjectPath(canonicalRoot, relativeDir);
  const stat = fs.statSync(targetDir);
  if (!stat.isDirectory()) {
    throw new Error('目标路径不是目录');
  }

  const entries = fs.readdirSync(targetDir, { withFileTypes: true });
  const nodes: FileTreeNode[] = [];

  for (const entry of entries) {
    if (entry.isDirectory() && IGNORED_DIRECTORIES.has(entry.name)) {
      continue;
    }

    const fullPath = path.join(targetDir, entry.name);
    const relPath = path.relative(canonicalRoot, fullPath).split(path.sep).join('/');

    if (entry.isDirectory()) {
      nodes.push({ name: entry.name, path: relPath, type: 'directory' });
    } else if (entry.isFile()) {
      let size = 0;
      try {
        size = fs.statSync(fullPath).size;
      } catch {
        size = 0;
      }
      nodes.push({ name: entry.name, path: relPath, type: 'file', size });
    }
  }

  return nodes.sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === 'directory' ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
}

/** 判断相对路径中是否包含隐藏父目录段（如 .local/、.idea/） */
function hasHiddenParentDir(relPath: string): boolean {
  const parts = relPath.split('/');
  if (parts.length <= 1) return false;
  return parts.slice(0, -1).some((seg) => seg.startsWith('.'));
}

/**
 * 在项目根目录内按完整路径段后缀安全查找匹配文件（忽略构建依赖目录与目录符号链接）。
 * 优先区分大小写匹配，未命中时回退大小写不敏感匹配；当存在普通源码目录命中时忽略隐藏目录副本。
 */
function findFilesByPathSuffix(canonicalRoot: string, rawSuffix: string): Array<{ fullPath: string; relativePath: string }> {
  const suffix = rawSuffix.replace(/^\.\/+/, '').replace(/^\/+/, '');
  if (!suffix) return [];
  const lowerSuffix = suffix.toLowerCase();

  const exactMatches: Array<{ fullPath: string; relativePath: string }> = [];
  const insensitiveMatches: Array<{ fullPath: string; relativePath: string }> = [];
  let visited = 0;

  const walk = (dir: string, depth: number) => {
    if (visited >= MAX_SCAN_FILES || depth > MAX_SCAN_DEPTH) {
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (visited >= MAX_SCAN_FILES) {
        return;
      }
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) {
          continue;
        }
        walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        visited += 1;
        const fullPath = path.join(dir, entry.name);
        const rel = path.relative(canonicalRoot, fullPath).split(path.sep).join('/');
        if (rel === suffix || rel.endsWith(`/${suffix}`)) {
          exactMatches.push({ fullPath, relativePath: rel });
        } else {
          const lowerRel = rel.toLowerCase();
          if (lowerRel === lowerSuffix || lowerRel.endsWith(`/${lowerSuffix}`)) {
            insensitiveMatches.push({ fullPath, relativePath: rel });
          }
        }
      }
    }
  };

  walk(canonicalRoot, 0);

  const rawCandidates = exactMatches.length > 0 ? exactMatches : insensitiveMatches;
  if (rawCandidates.length === 0) return [];

  // 若用户输入未显式指向隐藏目录，且存在非隐藏目录中的源码文件，过滤掉 .local/.idea 等备份副本
  const userRequestedHidden = hasHiddenParentDir(suffix);
  const nonHidden = userRequestedHidden
    ? rawCandidates
    : rawCandidates.filter((item) => !hasHiddenParentDir(item.relativePath));
  const preferred = nonHidden.length > 0 ? nonHidden : rawCandidates;

  // 逐一校验 realpath 严防符号链接越界
  const safeCandidates: Array<{ fullPath: string; relativePath: string }> = [];
  for (const item of preferred) {
    try {
      const real = fs.realpathSync(item.fullPath);
      if (real === canonicalRoot || real.startsWith(canonicalRoot + path.sep)) {
        safeCandidates.push({
          fullPath: real,
          relativePath: path.relative(canonicalRoot, real).split(path.sep).join('/'),
        });
      }
    } catch {
      // 忽略失效或无权读取的条目
    }
  }

  return safeCandidates.sort((a, b) => a.relativePath.length - b.relativePath.length || a.relativePath.localeCompare(b.relativePath));
}

/**
 * 解析并安全定位项目内的单个源码文件：
 * - 支持相对路径、带项目根目录前缀的绝对路径（含 file:// 与 Windows 路径）；
 * - 严格拦截 `../` 越界、项目外绝对路径与符号链接越界；
 * - 当精确路径不存在时，支持按完整路径段后缀唯一匹配（解决 AI 简写 `api.js`、`static/assets/app.js` 的跳转问题）。
 */
export function resolveProjectFilePath(
  projectRoot: string,
  rawPath: string,
): { fullPath: string; relativePath: string } {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error('文件路径不能为空');
  }

  const canonicalRoot = fs.realpathSync(projectRoot);
  const canonicalRootPosix = canonicalRoot.split(path.sep).join('/');

  let cleaned = trimmed;
  if (/^file:\/\//i.test(cleaned)) {
    cleaned = cleaned.replace(/^file:\/\//i, '');
    try {
      cleaned = decodeURIComponent(cleaned);
    } catch {
      // 保留原始字符串继续校验
    }
    if (/^\/[A-Za-z]:[\\/]/.test(cleaned)) {
      cleaned = cleaned.slice(1);
    }
  }

  // 处理 Windows 盘符路径或 WSL UNC 绝对路径：仅允许位于当前项目根目录内部
  if (/^[A-Za-z]:[\\/]/.test(cleaned) || /^\\\\(?:wsl\.localhost|wsl\$)\\/i.test(cleaned)) {
    const absPath = normalizeUserPath(cleaned);
    if (absPath !== canonicalRoot && !absPath.startsWith(canonicalRoot + path.sep)) {
      throw new Error('路径越界：拒绝访问项目根目录之外的文件');
    }
    cleaned = path.relative(canonicalRoot, absPath).split(path.sep).join('/');
  } else {
    cleaned = cleaned.replace(/\\/g, '/');
    if (cleaned === canonicalRootPosix || cleaned.startsWith(`${canonicalRootPosix}/`)) {
      cleaned = cleaned.slice(canonicalRootPosix.length);
    }
  }

  cleaned = cleaned.replace(/^\/+/, '').replace(/^(?:\.\/)+/, '');
  if (!cleaned) {
    throw new Error('文件路径不能为空');
  }

  const candidate = path.resolve(canonicalRoot, cleaned);
  if (candidate !== canonicalRoot && !candidate.startsWith(canonicalRoot + path.sep)) {
    throw new Error('路径越界：拒绝访问项目根目录之外的文件');
  }

  if (fs.existsSync(candidate)) {
    const canonicalTarget = fs.realpathSync(candidate);
    if (canonicalTarget !== canonicalRoot && !canonicalTarget.startsWith(canonicalRoot + path.sep)) {
      throw new Error('路径越界：符号链接指向项目根目录之外');
    }
    return {
      fullPath: canonicalTarget,
      relativePath: path.relative(canonicalRoot, canonicalTarget).split(path.sep).join('/'),
    };
  }

  // 含 `..` 分段的路径不做后缀模糊回退，直接按不存在处理
  if (cleaned.split('/').includes('..')) {
    throw new Error(`路径不存在：${rawPath}`);
  }

  const matched = findFilesByPathSuffix(canonicalRoot, cleaned);
  if (matched.length === 1) {
    return matched[0];
  }
  if (matched.length > 1) {
    const preview = matched
      .slice(0, 5)
      .map((m) => m.relativePath)
      .join('、');
    throw new Error(`存在多个同名文件（${rawPath}），请指定完整路径：${preview}`);
  }

  throw new Error(`路径不存在：${rawPath}`);
}

/** 只读读取项目内单个文本文件内容（拦截二进制文件并限制最大读取体积） */
export function readProjectFile(projectRoot: string, relativePath: string): FileContentDTO {
  if (!relativePath || relativePath.trim().length === 0) {
    throw new Error('文件路径不能为空');
  }
  const { fullPath, relativePath: resolvedRelPath } = resolveProjectFilePath(
    projectRoot,
    relativePath,
  );
  const stat = fs.statSync(fullPath);
  if (!stat.isFile()) {
    throw new Error('目标路径不是普通文件');
  }

  const readSize = Math.min(stat.size, MAX_READ_BYTES);
  const buffer = Buffer.alloc(readSize);
  const fd = fs.openSync(fullPath, 'r');
  try {
    fs.readSync(fd, buffer, 0, readSize, 0);
  } finally {
    fs.closeSync(fd);
  }

  // 检测前 4KB 是否包含空字节，避免把二进制文件当源码渲染
  const sampleLen = Math.min(readSize, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0) {
      throw new Error('该文件为二进制文件，不支持文本源码预览');
    }
  }

  const content = buffer.toString('utf8');
  const lineCount = content.length === 0 ? 0 : content.split(/\r?\n/).length;

  return {
    path: resolvedRelPath,
    language: detectLanguage(fullPath),
    content,
    lineCount,
    size: stat.size,
    truncated: stat.size > MAX_READ_BYTES,
  };
}

/** 轻量检索项目文件路径，供输入框 @文件 自动补全使用 */
export function searchProjectFiles(projectRoot: string, query: string, limit = 30): string[] {
  const canonicalRoot = fs.realpathSync(projectRoot);
  const needle = query.trim().toLowerCase();
  const matches: string[] = [];
  let visited = 0;

  const walk = (dir: string, depth: number) => {
    if (matches.length >= limit || visited >= MAX_SCAN_FILES || depth > MAX_SCAN_DEPTH) {
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= limit || visited >= MAX_SCAN_FILES) {
        return;
      }
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) {
          continue;
        }
        walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        visited += 1;
        const rel = path.relative(canonicalRoot, path.join(dir, entry.name)).split(path.sep).join('/');
        if (!needle || rel.toLowerCase().includes(needle)) {
          matches.push(rel);
        }
      }
    }
  };

  walk(canonicalRoot, 0);
  return matches;
}
