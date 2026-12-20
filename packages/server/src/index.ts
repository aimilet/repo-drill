/**
 * CodeLearn Studio 本地服务启动入口。
 * 默认监听 127.0.0.1:3721，并在收到退出信号时清理全部活跃 CLI 子进程并落盘 SQLite。
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServerApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 3721);
  const host = process.env.HOST ?? '127.0.0.1';
  const dataDir = process.env.CODELEARN_DATA_DIR ?? path.join(REPO_ROOT, 'data');
  const dbPath = path.join(dataDir, 'codelearn.sqlite');

  const { app, db, agentManager } = await createServerApp({
    dbPath,
    dataDir,
    logger: true,
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, '收到退出信号，正在终止子进程并关闭服务');
    agentManager.abortAll();
    await app.close();
    db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port, host });
  app.log.info(`CodeLearn Studio 服务已就绪：http://${host}:${port}`);
}

main().catch((err) => {
  console.error('CodeLearn Studio 启动失败：', err);
  process.exit(1);
});
