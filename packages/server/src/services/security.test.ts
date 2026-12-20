/**
 * Git 输入校验与文件安全访问边界单元测试。
 * 覆盖 GitHub URL 白名单、分支名防注入、路径穿越与符号链接越界拦截。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listProjectTree, readProjectFile, resolveSafeProjectPath } from './fileService.js';
import { assertSafeGitRef, parseGithubRepoInput } from './gitService.js';
import { normalizeUserPath } from './pathUtils.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codelearn-sec-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('gitService 输入安全校验', () => {
  it('正确解析合法的 GitHub 仓库简写、HTTPS 与 SSH 地址', () => {
    expect(parseGithubRepoInput('vercel/next.js')).toMatchObject({
      owner: 'vercel',
      repo: 'next.js',
      httpsUrl: 'https://github.com/vercel/next.js.git',
    });
    expect(parseGithubRepoInput('https://github.com/facebook/react.git')).toMatchObject({
      owner: 'facebook',
      repo: 'react',
    });
    expect(parseGithubRepoInput('git@github.com:openai/codex.git')).toMatchObject({
      owner: 'openai',
      repo: 'codex',
      protocol: 'ssh',
    });
  });

  it('拒绝非法协议与路径穿越仓库地址', () => {
    expect(() => parseGithubRepoInput('file:///etc/passwd')).toThrow();
    expect(() => parseGithubRepoInput('https://evil.example/a/b')).toThrow();
    expect(() => parseGithubRepoInput('../secret/repo')).toThrow();
    expect(() => parseGithubRepoInput('owner/repo;rm -rf /')).toThrow();
  });

  it('拒绝以横线开头或含 .. 的 Git 分支名', () => {
    expect(assertSafeGitRef('main')).toBe('main');
    expect(assertSafeGitRef('release/v1.2.0')).toBe('release/v1.2.0');
    expect(() => assertSafeGitRef('--upload-pack=evil')).toThrow();
    expect(() => assertSafeGitRef('main..evil')).toThrow();
  });
});

describe('fileService 路径与文件安全边界', () => {
  it('拦截 ../ 路径穿越、符号链接越界和二进制文件', () => {
    const root = createTempDir();
    const outside = createTempDir();
    fs.writeFileSync(path.join(root, 'index.ts'), 'export const ok = 1;\n');
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'top-secret');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'));
    fs.writeFileSync(path.join(root, 'bin.dat'), Buffer.from([0x89, 0x50, 0x00, 0x47]));
    fs.mkdirSync(path.join(root, 'node_modules'));
    fs.writeFileSync(path.join(root, 'node_modules', 'dep.js'), '');

    expect(() => resolveSafeProjectPath(root, '../secret.txt')).toThrow();
    expect(() => resolveSafeProjectPath(root, 'link.txt')).toThrow();
    expect(() => readProjectFile(root, 'bin.dat')).toThrow();

    const tree = listProjectTree(root);
    expect(tree.map((n) => n.name)).not.toContain('node_modules');

    const content = readProjectFile(root, 'index.ts');
    expect(content.language).toBe('typescript');
    expect(content.lineCount).toBe(2);
  });
});

describe('pathUtils Windows/WSL 路径自动转换', () => {
  it('在 Linux/WSL 环境下自动将 Windows 盘符、带引号路径与 WSL UNC 路径转为标准路径', () => {
    expect(normalizeUserPath('D:\\projects\\demo', 'linux', '/mnt')).toBe('/mnt/d/projects/demo');
    expect(normalizeUserPath('"C:\\Users\\Alice\\My App\\"', 'linux', '/mnt')).toBe(
      '/mnt/c/Users/Alice/My App',
    );
    expect(normalizeUserPath('e:/code/demo', 'linux', '/mnt')).toBe('/mnt/e/code/demo');
    expect(normalizeUserPath('D:', 'linux', '/mnt')).toBe('/mnt/d');
    expect(normalizeUserPath('\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo', 'linux', '/mnt')).toBe(
      '/home/dev/repo',
    );
    expect(normalizeUserPath('\\\\wsl$\\Debian\\srv\\app', 'linux', '/mnt')).toBe('/srv/app');
  });
});
