import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 后端端口与 run.py / 启动网站.bat 保持一致，可用 EVOLVE_PORT 覆盖
const port = (globalThis as typeof globalThis & { process?: { env: Record<string, string | undefined> } }).process?.env.EVOLVE_PORT || '8001'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: `http://127.0.0.1:${port}`, changeOrigin: true },
    },
  },
})
