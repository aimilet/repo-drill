/**
 * Vite 前端构建与本地开发代理配置。
 * 开发期将 /api 与 /sandbox-libs 代理至本地 Fastify 服务（默认 127.0.0.1:3721）。
 */

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3721',
        changeOrigin: true,
      },
      '/sandbox-libs': {
        target: 'http://127.0.0.1:3721',
        changeOrigin: true,
      },
    },
  },
});
