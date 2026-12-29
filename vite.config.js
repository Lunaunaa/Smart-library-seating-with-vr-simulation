import { createReadStream, statSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

function unityDataResponseHeaders() {
  const serveUnityData = (root) => (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method)) return next()
    const pathname = new URL(req.url || '/', 'http://vite.local').pathname
    if (pathname !== '/unity/Build/unity.data.br') return next()

    const file = resolve(root, 'unity/Build/unity.data.br')
    let stat
    try {
      stat = statSync(file)
      if (!stat.isFile()) return next()
    } catch {
      return next()
    }

    res.statusCode = 200
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Encoding', 'br')
    res.setHeader('Content-Length', String(stat.size))
    res.setHeader('Cache-Control', 'no-cache')
    if (req.method === 'HEAD') return res.end()

    const stream = createReadStream(file)
    stream.on('error', next)
    stream.pipe(res)
  }

  return {
    name: 'seatspace-unity-data-response-headers',
    configureServer(server) {
      server.middlewares.use(serveUnityData(server.config.publicDir))
    },
    configurePreviewServer(server) {
      const outputRoot = resolve(server.config.root, server.config.build.outDir)
      server.middlewares.use(serveUnityData(outputRoot))
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), unityDataResponseHeaders()],
  server: {
    // Watching Unity's generated package cache keeps directory handles open on
    // Windows and prevents Unity Package Manager from renaming packages.
    watch: {
      ignored: [
        '**/UnityVirtualLibrary',
        '**/UnityVirtualLibrary/**',
        '**/UnityVirtualLibraryBuildTemp',
        '**/UnityVirtualLibraryBuildTemp/**',
        '**/tmp/**',
        '**/dist/**',
      ],
    },
    proxy: {
      '/api': 'http://127.0.0.1:4000',
    },
  },
})
