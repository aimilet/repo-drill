/**
 * 前端 REST API 与 SSE 流式事件消费客户端。
 * 统一处理 HTTP 错误提取与基于 fetch ReadableStream 的 SSE 帧解析。
 */

import type {
  AgentEngine,
  AgentEvent,
  AppSettingsDTO,
  CloneProgressEvent,
  EnvCheckResult,
  FileContentDTO,
  FileTreeNode,
  GithubAuthMode,
  GitRefsDTO,
  InterviewConfig,
  LearningStyle,
  MessageDTO,
  PinnedWidgetDTO,
  ProjectDTO,
  SessionDTO,
  SessionMode,
  WidgetKind,
  WidgetMode,
} from '@codelearn/shared';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let message = `请求失败 (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // 忽略非 JSON 错误体
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

/** 消费 POST SSE 流并按条回调解析后的 JSON 事件 */
async function consumeSseStream<T>(
  url: string,
  body: unknown,
  onEvent: (event: T) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok || !res.body) {
    let message = `流式请求失败 (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // 忽略非 JSON 错误体
    }
    throw new Error(message);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let sepIdx = buffer.indexOf('\n\n');
    while (sepIdx !== -1) {
      const rawFrame = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      for (const line of rawFrame.split('\n')) {
        if (line.startsWith('data: ')) {
          const jsonStr = line.slice(6).trim();
          if (jsonStr) {
            try {
              onEvent(JSON.parse(jsonStr) as T);
            } catch {
              // 忽略格式异常帧
            }
          }
        }
      }
      sepIdx = buffer.indexOf('\n\n');
    }
  }
}

export const api = {
  checkEnv: () => requestJson<EnvCheckResult>('/api/env/check'),

  getSettings: () => requestJson<AppSettingsDTO>('/api/settings'),

  updateSettings: (payload: {
    workspaceRoot?: string;
    defaultEngine?: AgentEngine;
    defaultReadOnly?: boolean;
    defaultLearningStyle?: LearningStyle;
    githubAuthMode?: GithubAuthMode;
    githubPat?: string | null;
  }) =>
    requestJson<AppSettingsDTO>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  listProjects: () => requestJson<ProjectDTO[]>('/api/projects'),

  browseDirs: (dir?: string) =>
    requestJson<{
      currentPath: string;
      parentPath: string | null;
      quickRoots: Array<{ label: string; path: string }>;
      directories: Array<{ name: string; path: string }>;
    }>(`/api/projects/browse${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`),

  importLocalProject: (localPath: string, name?: string) =>
    requestJson<ProjectDTO>('/api/projects/import-local', {
      method: 'POST',
      body: JSON.stringify({ localPath, name }),
    }),

  cloneGithubProject: (
    payload: { repoInput: string; branch?: string; workspaceRoot?: string },
    onEvent: (evt: CloneProgressEvent) => void,
    signal?: AbortSignal,
  ) => consumeSseStream<CloneProgressEvent>('/api/projects/clone', payload, onEvent, signal),

  deleteProject: (projectId: string) =>
    requestJson<{ deleted: boolean }>(`/api/projects/${projectId}`, { method: 'DELETE' }),

  listGitRefs: (projectId: string) => requestJson<GitRefsDTO>(`/api/projects/${projectId}/git/refs`),

  checkoutGitRef: (projectId: string, ref: string) =>
    requestJson<ProjectDTO>(`/api/projects/${projectId}/git/checkout`, {
      method: 'POST',
      body: JSON.stringify({ ref }),
    }),

  pullGitRepo: (projectId: string) =>
    requestJson<ProjectDTO>(`/api/projects/${projectId}/git/pull`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  getFileTree: (projectId: string, relDir = '') =>
    requestJson<FileTreeNode[]>(
      `/api/projects/${projectId}/tree${relDir ? `?path=${encodeURIComponent(relDir)}` : ''}`,
    ),

  readFile: (projectId: string, relPath: string) =>
    requestJson<FileContentDTO>(`/api/projects/${projectId}/file?path=${encodeURIComponent(relPath)}`),

  searchFiles: (projectId: string, q: string) =>
    requestJson<string[]>(`/api/projects/${projectId}/search-files?q=${encodeURIComponent(q)}`),

  listSessions: (projectId: string) => requestJson<SessionDTO[]>(`/api/projects/${projectId}/sessions`),

  createSession: (
    projectId: string,
    engine: AgentEngine,
    readOnly: boolean,
    title?: string,
    options?: { mode?: SessionMode; interviewConfig?: InterviewConfig },
  ) =>
    requestJson<SessionDTO>(`/api/projects/${projectId}/sessions`, {
      method: 'POST',
      body: JSON.stringify({
        engine,
        readOnly,
        title,
        mode: options?.mode ?? 'learn',
        interviewConfig: options?.interviewConfig,
      }),
    }),

  deleteSession: (sessionId: string) =>
    requestJson<{ deleted: boolean }>(`/api/sessions/${sessionId}`, { method: 'DELETE' }),

  listMessages: (sessionId: string) => requestJson<MessageDTO[]>(`/api/sessions/${sessionId}/messages`),

  sendMessageStream: (
    sessionId: string,
    prompt: string,
    learningStyle: LearningStyle,
    onEvent: (evt: AgentEvent) => void,
    signal?: AbortSignal,
  ) =>
    consumeSseStream<AgentEvent>(
      `/api/sessions/${sessionId}/messages`,
      { prompt, learningStyle },
      onEvent,
      signal,
    ),

  abortSession: (sessionId: string) =>
    requestJson<{ aborted: boolean }>(`/api/sessions/${sessionId}/abort`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  listPins: (projectId: string) => requestJson<PinnedWidgetDTO[]>(`/api/projects/${projectId}/pins`),

  createPin: (
    projectId: string,
    payload: {
      sessionId?: string | null;
      messageId?: string | null;
      title: string;
      mode: WidgetMode;
      kind: WidgetKind;
      payload: string;
    },
  ) =>
    requestJson<PinnedWidgetDTO>(`/api/projects/${projectId}/pins`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deletePin: (pinId: string) =>
    requestJson<{ deleted: boolean }>(`/api/pins/${pinId}`, { method: 'DELETE' }),
};
