/**
 * 项目源码只读浏览与文件检索服务。
 * 提供防路径穿越校验、高频大目录过滤、单层懒加载文件树、限长只读文件读取及 @文件 模糊检索。
 */

import fs from 'node:fs';
import path from 'node:path';
import type { FileContentDTO, FileTreeNode } from '@codelearn/shared';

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

/** 只读读取项目内单个文本文件内容（拦截二进制文件并限制最大读取体积） */
export function readProjectFile(projectRoot: string, relativePath: string): FileContentDTO {
  if (!relativePath || relativePath.trim().length === 0) {
    throw new Error('文件路径不能为空');
  }
  const fullPath = resolveSafeProjectPath(projectRoot, relativePath);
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
    path: relativePath.replace(/^[/\\]+/, '').split('\\').join('/'),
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
  const maxVisited = 4000;
  let visited = 0;

  const walk = (dir: string, depth: number) => {
    if (matches.length >= limit || visited >= maxVisited || depth > 8) {
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= limit || visited >= maxVisited) {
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
