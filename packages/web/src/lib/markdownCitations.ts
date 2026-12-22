/**
 * 对话 Markdown 中的源码路径引用识别与安全渲染工具。
 * 在 marked AST 渲染阶段统一处理两类代码跳转语法：
 * 1) Markdown 链接形式的源码锚点（如 [`protocol.js:12-35`](src/.../protocol.js#L12)），直接渲染为
 *    `.file-cite-btn` 按钮并保留完整路径与起止行号，杜绝 `<a><button>` 嵌套导致的页面刷新；
 * 2) 行内代码形式的路径或短文件名引用（如 `src/index.ts:42`、`api.js`），且不误伤围栏代码块。
 */

import { Marked, type Tokens } from 'marked';

export interface FileCitation {
  filePath: string;
  startLine?: number;
  endLine?: number;
}

/** 无目录斜杠时允许识别为源码/配置文件的扩展名白名单（刻意排除 log/env/id/data 等易与代码属性冲突的词） */
const BARE_FILENAME_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'go',
  'rs',
  'java',
  'kt',
  'kts',
  'scala',
  'c',
  'h',
  'cc',
  'cpp',
  'hpp',
  'cs',
  'rb',
  'php',
  'swift',
  'lua',
  'sh',
  'bash',
  'zsh',
  'json',
  'jsonl',
  'md',
  'mdx',
  'css',
  'scss',
  'less',
  'html',
  'htm',
  'xml',
  'svg',
  'yml',
  'yaml',
  'toml',
  'sql',
  'vue',
  'svelte',
  'graphql',
  'gql',
  'prisma',
  'properties',
  'gradle',
  'tf',
  'proto',
]);

/** 常见无扩展名项目文件名白名单 */
const KNOWN_EXTENSIONLESS_FILES = new Set(['dockerfile', 'makefile', 'procfile', 'jenkinsfile']);

/** 判断 href 是否为外部链接（应在新标签页打开，绝不作为项目源码处理） */
export function isExternalHref(href: string): boolean {
  const trimmed = href.trim();
  return /^(https?:|mailto:|tel:)/i.test(trimmed) || trimmed.startsWith('//');
}

/** 转义 HTML 文本与属性中的特殊字符 */
function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 还原 marked codespan 中常见 HTML 实体，避免正则匹配误判 */
function decodeBasicEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** 校验并规范化正整数起止行号 */
function normalizeLineRange(
  startRaw?: string,
  endRaw?: string,
): { startLine?: number; endLine?: number } {
  if (!startRaw) return {};
  const start = Number.parseInt(startRaw, 10);
  if (!Number.isFinite(start) || start <= 0) return {};
  if (!endRaw) return { startLine: start };
  const end = Number.parseInt(endRaw, 10);
  if (!Number.isFinite(end) || end <= 0) return { startLine: start };
  return end >= start ? { startLine: start, endLine: end } : { startLine: start, endLine: start };
}

/** 尝试对 URL 编码路径解码，非法百分号序列保持原样 */
function safeDecodeUri(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * 从字符串尾部提取行号范围（支持 `#L12-L35`、`#L12-35`、`#12-35`、`:12-35`、`:12` 等形式）。
 */
export function splitPathAndLineRange(raw: string): {
  pathPart: string;
  startLine?: number;
  endLine?: number;
} {
  const trimmed = raw.trim();

  // 优先匹配 #L12-L35 / #L12-35 / #12-35 / #L12 / #12
  const hashMatch = /^(.*?)#L?(\d+)(?:-L?(\d+))?$/i.exec(trimmed);
  if (hashMatch && hashMatch[1]) {
    const range = normalizeLineRange(hashMatch[2], hashMatch[3]);
    return { pathPart: hashMatch[1], ...range };
  }

  // 再匹配 :12-35 / :12（避免误截 Windows 盘符 C:\...）
  const colonMatch = /^(.*?):(\d+)(?:-(\d+))?$/.exec(trimmed);
  if (colonMatch && colonMatch[1] && !/^[A-Za-z]$/.test(colonMatch[1])) {
    const range = normalizeLineRange(colonMatch[2], colonMatch[3]);
    return { pathPart: colonMatch[1], ...range };
  }

  return { pathPart: trimmed };
}

/** 判断规范化后的路径部分是否符合项目源码文件特征 */
function looksLikeSourceFilePath(pathPart: string, fromLinkHref: boolean): boolean {
  if (!pathPart || pathPart.length > 500) return false;
  if (isExternalHref(pathPart)) return false;
  if (/^(javascript:|data:|vbscript:|blob:)/i.test(pathPart)) return false;
  if (pathPart.startsWith('#')) return false;
  if (/[<>{}`"'|?*]/.test(pathPart)) return false;
  // 行内反引号引用不允许包含空白（如 "POST /api/v1"）；Markdown href 允许解码后的空格文件名
  if (!fromLinkHref && /\s/.test(pathPart)) return false;

  const normalized = pathPart.replace(/\\/g, '/').replace(/\/+$/, '');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return false;
  const baseName = segments[segments.length - 1];
  const lowerBase = baseName.toLowerCase();

  if (KNOWN_EXTENSIONLESS_FILES.has(lowerBase)) {
    return true;
  }

  const dotIdx = baseName.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === baseName.length - 1) {
    return false;
  }
  const ext = baseName.slice(dotIdx + 1).toLowerCase();
  if (!/^[a-z][a-z0-9]{0,11}$/.test(ext)) {
    // 排除纯数字后缀（如 v1.2.3、127.0.0.1）
    return false;
  }

  const hasSlash = normalized.includes('/');
  if (!hasSlash) {
    return BARE_FILENAME_EXTENSIONS.has(ext);
  }
  return true;
}

/**
 * 解析单个源码路径引用（支持 Markdown 链接 href、行内代码或 openFile 入参）。
 * 返回 null 表示该字符串不是源码文件引用。
 */
export function parseFileCitation(
  raw: string,
  options?: { fromLinkHref?: boolean },
): FileCitation | null {
  const fromLinkHref = options?.fromLinkHref ?? false;
  let cleaned = raw.trim();
  if (!cleaned) return null;
  if (isExternalHref(cleaned) || cleaned.startsWith('#')) return null;
  if (/^(javascript:|data:|vbscript:|blob:)/i.test(cleaned)) return null;

  // 兼容 file:// 协议本地链接
  if (/^file:\/\//i.test(cleaned)) {
    cleaned = safeDecodeUri(cleaned.replace(/^file:\/\//i, ''));
    // Windows file:///D:/foo/bar 去掉多余前导斜杠
    if (/^\/[A-Za-z]:[\\/]/.test(cleaned)) {
      cleaned = cleaned.slice(1);
    }
  } else if (fromLinkHref) {
    cleaned = safeDecodeUri(cleaned);
  }

  const { pathPart, startLine, endLine } = splitPathAndLineRange(cleaned);
  // 去掉可选的查询串（仅在 href 中偶见）
  const purePath = fromLinkHref ? pathPart.split('?')[0] : pathPart;
  const normalizedPath = purePath.replace(/\\/g, '/').replace(/^\.\//, '');

  if (!looksLikeSourceFilePath(normalizedPath, fromLinkHref)) {
    return null;
  }

  return {
    filePath: normalizedPath,
    startLine,
    endLine,
  };
}

/** 构造统一的可点击源码跳转按钮 HTML */
function buildCiteButtonHtml(citation: FileCitation, displayLabel: string): string {
  const startAttr = citation.startLine ? String(citation.startLine) : '';
  const endAttr = citation.endLine ? String(citation.endLine) : '';
  const rangeSuffix = citation.startLine
    ? `:${citation.startLine}${citation.endLine && citation.endLine !== citation.startLine ? `-${citation.endLine}` : ''}`
    : '';
  const tooltip = `${citation.filePath}${rangeSuffix}`;

  return `<button type="button" class="file-cite-btn" data-file="${escapeHtml(citation.filePath)}" data-start="${startAttr}" data-end="${endAttr}" title="${escapeHtml(tooltip)}">${escapeHtml(displayLabel)}</button>`;
}

/**
 * 将对话 Markdown 渲染为原始 HTML（调用方必须再经过 DOMPurify 清洗）：
 * - 源码 Markdown 链接直接转为 `.file-cite-btn` 按钮，且用显示文本补全缺失的结束行号；
 * - 外部链接附加 `target="_blank" rel="noopener noreferrer"`，避免在当前 SPA 标签页导航；
 * - 行内 `path:line` 与常见源码短文件名转为 `.file-cite-btn`，不影响围栏代码块。
 */
export function renderCitationHtml(markdown: string): string {
  let insideLink = false;

  const instance = new Marked({
    async: false,
    breaks: true,
    gfm: true,
    renderer: {
      link(token: Tokens.Link): string {
        const href = (token.href ?? '').trim();

        // 1. 外部链接：在新窗口打开，内部不生成嵌套 button
        if (isExternalHref(href)) {
          insideLink = true;
          let innerHtml: string;
          try {
            innerHtml = this.parser.parseInline(token.tokens);
          } finally {
            insideLink = false;
          }
          const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : '';
          return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"${titleAttr}>${innerHtml}</a>`;
        }

        // 2. 项目源码链接：直接渲染为单层跳转按钮，彻底消除 <a><button> 嵌套导致的刷新
        const citation = parseFileCitation(href, { fromLinkHref: true });
        if (citation) {
          const plainLabel = decodeBasicEntities(
            this.parser.parseInline(token.tokens, this.parser.textRenderer),
          ).trim();
          const labelRange = splitPathAndLineRange(plainLabel);

          // 兼容 Claude 常见写法：[`protocol.js:12-35`](src/.../protocol.js#L12)
          if (!citation.startLine && labelRange.startLine) {
            citation.startLine = labelRange.startLine;
            citation.endLine = labelRange.endLine;
          } else if (
            citation.startLine &&
            !citation.endLine &&
            labelRange.startLine === citation.startLine &&
            labelRange.endLine
          ) {
            citation.endLine = labelRange.endLine;
          }

          const displayLabel = plainLabel || citation.filePath;
          return buildCiteButtonHtml(citation, displayLabel);
        }

        // 3. 页内锚点或其它非源码链接：正常渲染，但不允许内部再嵌 button
        insideLink = true;
        let innerHtml: string;
        try {
          innerHtml = this.parser.parseInline(token.tokens);
        } finally {
          insideLink = false;
        }
        const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : '';
        return `<a href="${escapeHtml(href)}"${titleAttr}>${innerHtml}</a>`;
      },

      codespan(token: Tokens.Codespan): string {
        if (insideLink) {
          return `<code>${token.text}</code>`;
        }
        const decoded = decodeBasicEntities(token.text);
        const citation = parseFileCitation(decoded, { fromLinkHref: false });
        if (!citation) {
          return `<code>${token.text}</code>`;
        }
        return buildCiteButtonHtml(citation, decoded);
      },
    },
  });

  return instance.parse(markdown, { async: false }) as string;
}
