import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

// Local development only: read the public Supabase settings from the shared
// Boses Bantay .env (Downloads\BOSES BANTAY\.env, or BOSES_BANTAY_ENV_FILE).
// Only the public URL and anon (publishable) key reach the browser.
const envCandidates = [process.env.BOSES_BANTAY_ENV_FILE, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'), path.join(os.homedir(), 'Downloads', 'BOSES_BANTAY', '.env'), path.join(os.homedir(), 'Downloads', 'BOSES BANTAY', '.env')].filter(Boolean)
const sharedEnvFile = envCandidates.find((file) => existsSync(file)) || envCandidates[0]
const sharedEnv = existsSync(sharedEnvFile) ? loadEnv('development', path.dirname(sharedEnvFile), '') : {}
const publicEnv = {
  VITE_SUPABASE_URL: sharedEnv.VITE_SUPABASE_URL || sharedEnv.BB_SUPABASE_URL,
  VITE_SUPABASE_ANON_KEY: sharedEnv.VITE_SUPABASE_ANON_KEY || sharedEnv.BB_SUPABASE_ANON_KEY,
}
for (const [name, value] of Object.entries(publicEnv)) {
  if (value && !process.env[name]) process.env[name] = value
}

export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'local-document-access',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!request.url?.startsWith('/api/barangay-bot')) return next()
        const local = ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(request.socket.remoteAddress)
        const origin = request.headers.origin
        const sameOrigin = !origin || origin === `http://${request.headers.host}` || origin === `https://${request.headers.host}`
        const site = request.headers['sec-fetch-site']
        if (!local || !sameOrigin || (site && !['same-origin','none'].includes(site))) {
          response.writeHead(403, { 'Content-Type': 'application/json' })
          return response.end(JSON.stringify({ error: 'Document management is available only from this computer’s localhost website.' }))
        }
        next()
      })
    },
  }],
  server: {
    open: true,
    proxy: {
      // A test copy of the bot beside the live one, when it runs: "Test the bot" uses it, and residents are not affected.
      '/api/barangay-bot-test': { target: 'http://127.0.0.1:8766', changeOrigin: false, rewrite: path => path.replace(/^\/api\/barangay-bot-test/, ''), timeout: 960000, proxyTimeout: 960000 },
      // The Barangay Bot service that the Services App runs on this computer.
      '/api/barangay-bot': { target: 'http://127.0.0.1:8765', changeOrigin: false, rewrite: path => path.replace(/^\/api\/barangay-bot/, ''), timeout: 960000, proxyTimeout: 960000 },
    },
  },
})
