import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

const shared = { '@shared': resolve(__dirname, 'src/shared') }

/** Built copies drop the development server's entries (ws:, localhost) from the page's content security policy */
const strictCsp: Plugin = {
  name: 'letterwing-strict-csp',
  apply: 'build',
  transformIndexHtml(html) {
    const out = html.replace("connect-src 'self' ws: http://localhost:*", "connect-src 'self'")
    if (out === html || /ws:|localhost/.test(out)) throw new Error('index.html: development CSP entries not found or not removed')
    return out
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: shared }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: shared }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: { alias: shared },
    plugins: [react(), strictCsp],
    build: { rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') } }
  }
})
