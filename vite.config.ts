import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vitest/config'
import type { Connect } from 'vite'
import react from '@vitejs/plugin-react'
import { createMonitorMiddleware, startScheduledMonitoring } from './server/monitor.mjs'
import { createAgentMiddleware } from './server/agent.mjs'
import { createSolisMiddleware } from './server/solis.mjs'

function localApiPlugin(scheduleMonitoring: boolean): Plugin {
  const install = (middlewares: Connect.Server, onClose: (cleanup: () => void) => void) => {
    middlewares.use((_req, res, next) => {
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
      res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
      res.setHeader('Cross-Origin-Resource-Policy', 'same-site')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
      next()
    })
    const solis = createSolisMiddleware()
    middlewares.use(solis)
    onClose(() => solis.close())
    middlewares.use(createAgentMiddleware())
    middlewares.use(createMonitorMiddleware())
    if (scheduleMonitoring) void startScheduledMonitoring()
  }
  return {
    name: 'solis-local-api',
    configureServer(server) { install(server.middlewares, (cleanup) => server.httpServer?.once('close', cleanup)) },
    configurePreviewServer(server) { install(server.middlewares, (cleanup) => server.httpServer?.once('close', cleanup)) },
  }
}

export default defineConfig({
  plugins: [react(), localApiPlugin(!process.env.VITEST)],
  build: {
    rollupOptions: {
      input: {
        solis: fileURLToPath(new URL('./index.html', import.meta.url)),
        workspace: fileURLToPath(new URL('./workspace.html', import.meta.url)),
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 3000,
    strictPort: true,
    watch: { ignored: ['**/artifacts/reference-solis-campus/**'] },
  },
  preview: {
    host: '127.0.0.1',
    port: 3000,
    strictPort: true,
  },
  test: {
    environment: 'jsdom',
    globals: true,
  },
})
