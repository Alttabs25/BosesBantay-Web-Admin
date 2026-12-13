import { defineConfig } from 'vite'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { request as httpRequest } from 'node:http'
import path from 'node:path'
import os from 'node:os'
const keyFolder = fileURLToPath(new URL('./services/document-admin/.private/', import.meta.url))
mkdirSync(keyFolder, { recursive: true })
const keyPath = keyFolder + '/local-proxy.key'
try { writeFileSync(keyPath, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }) } catch (error) { if (error.code !== 'EEXIST') throw error }
const proxyKey = readFileSync(keyPath, 'utf8').trim()
const sharedEnvFile = process.env.BOSES_BANTAY_ENV_FILE || path.join(os.homedir(), 'Downloads', 'BOSES BANTAY', '.env')
const sharedEnvDir = path.dirname(sharedEnvFile)
const sharedEnv = existsSync(sharedEnvFile) ? loadEnv('development', sharedEnvDir, '') : {}

// Import the shared local stack config into the Node/Vite process only. Vite's
// default envPrefix still exposes VITE_* keys only to browser code; service
// credentials remain available to the local adapter child process only.
const serverEnv = {
  // Public read-only laptop status endpoint. On a local checkout this defaults
  // to the shared .env value; hosted builds can set VITE_LOCAL_STATUS_ENDPOINT.
  VITE_LOCAL_STATUS_ENDPOINT: process.env.VITE_LOCAL_STATUS_ENDPOINT || sharedEnv.BB_MOBILE_API_URL,
  VITE_SUPABASE_URL: sharedEnv.BB_SUPABASE_URL,
  VITE_SUPABASE_ANON_KEY: sharedEnv.BB_SUPABASE_ANON_KEY,
  SUPABASE_URL: sharedEnv.BB_SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: sharedEnv.BB_SUPABASE_SERVICE_ROLE_KEY,
  RAG_API_KEY: sharedEnv.BB_MOBILE_API_KEY,
  OLLAMA_HOST: sharedEnv.BB_OLLAMA_HOST,
  WHISPER_SERVICE_DIR: sharedEnv.BB_WHISPER_SERVICE_DIR,
  WHISPER_PYTHON: sharedEnv.BB_WHISPER_PYTHON,
  VOICE_UPSTREAM_URL: sharedEnv.BB_VOICE_UPSTREAM_URL,
  VOICE_UPSTREAM_API_KEY: sharedEnv.BB_VOICE_UPSTREAM_API_KEY,
}
for (const [name, value] of Object.entries(serverEnv)) {
  if (value && !process.env[name]) process.env[name] = value
}

export default defineConfig({
  // Deliberately public configuration: the browser needs the status URL, but
  // never receives backend credentials through this setting.
  define: {
    'import.meta.env.VITE_LOCAL_STATUS_ENDPOINT': JSON.stringify(serverEnv.VITE_LOCAL_STATUS_ENDPOINT || ''),
  },
  envDir: existsSync(sharedEnvFile) ? sharedEnvDir : process.cwd(),
  plugins: [react(), tailwindcss(), {
    name: 'local-document-access',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!request.url?.startsWith('/api/document-admin')) return next()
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

      // Start only the local document-admin control API needed by this page.
      // This does not start Ollama, Whisper, or the mobile chat gateway.
      // Without it the first Services/Documents request races a separately
      // launched process and Vite logs ECONNREFUSED on port 8766.
      return async () => {
        const ragRoot = process.env.BOSES_RAG_ROOT || path.join(os.homedir(), 'Downloads', 'BOSES BANTAY', 'boses-bantay-mobile', 'services', 'chatbot', 'rag-bot')
        const python = path.join(ragRoot, '.venv', 'Scripts', 'python.exe')
        const adminServer = fileURLToPath(new URL('./services/document-admin/server.py', import.meta.url))

        const isHealthy = () => new Promise(resolve => {
          const request = httpRequest({ hostname: '127.0.0.1', port: 8766, path: '/health', method: 'GET', timeout: 700 }, response => {
            response.resume()
            resolve(response.statusCode === 200)
          })
          request.on('error', () => resolve(false))
          request.on('timeout', () => { request.destroy(); resolve(false) })
          request.end()
        })

        if (!(await isHealthy())) {
          if (!existsSync(python) || !existsSync(adminServer)) {
            console.warn(`[document-admin] Not started: Python environment or RAG project is missing. Expected ${python}`)
            return
          }

          const child = spawn(python, [adminServer, '--rag-root', ragRoot], {
            cwd: ragRoot,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          })
          let startupOutput = ''
          const collect = chunk => {
            startupOutput = (startupOutput + chunk.toString()).slice(-4000)
            for (const line of chunk.toString().trimEnd().split(/\r?\n/)) {
              if (line) server.config.logger.info(`[document-admin] ${line}`)
            }
          }
          child.stdout.on('data', collect)
          child.stderr.on('data', collect)
          child.once('error', error => server.config.logger.error(`[document-admin] Could not start: ${error.message}`))
          child.once('exit', code => {
            if (code !== null && code !== 0) server.config.logger.error(`[document-admin] Exited with code ${code}. ${startupOutput.trim()}`)
          })

          for (let attempt = 0; attempt < 50; attempt += 1) {
            if (await isHealthy()) {
              server.config.logger.info('Document admin ready on http://127.0.0.1:8766')
              break
            }
            if (child.exitCode !== null) {
              server.config.logger.error(`[document-admin] Startup failed. ${startupOutput.trim() || 'Check the rag-bot Python environment and its .env configuration.'}`)
              break
            }
            await new Promise(resolve => setTimeout(resolve, 300))
          }
          if (!(await isHealthy()) && child.exitCode === null) {
            server.config.logger.warn('Document admin is still starting. Services and Documents may take a few seconds to become available.')
          }

          server.httpServer?.once('close', () => {
            if (child.exitCode === null) child.kill()
          })
        } else {
          server.config.logger.info('Document admin already running on http://127.0.0.1:8766')
        }
      }
    },
  }],
  server: {
    open: true,
    proxy: {
      '/api/document-admin': {
        target: 'http://127.0.0.1:8766', changeOrigin: false,
        rewrite: path => path.replace(/^\/api\/document-admin/, ''),
        timeout: 960000, proxyTimeout: 960000,
        configure(proxy) {
          proxy.on('proxyReq', proxyRequest => { proxyRequest.setHeader('X-Document-Local-Key', proxyKey); proxyRequest.removeHeader('Authorization') })
        },
      },
    },
  },
})
