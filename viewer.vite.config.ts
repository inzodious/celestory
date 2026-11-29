/**
 * The published-dashboard viewer: a static, self-contained web app (src/renderer/viewer/index.html) that Celestory copies
 * next to `report.wbi` when publishing. Built into out/viewer with relative URLs so it runs from any folder.
 */
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { thirdPartyLicenses } from './scripts/licenses'

const licenses = thirdPartyLicenses({ title: 'Celestory dashboard viewer: third-party licenses' })

export default defineConfig({
  root: resolve(import.meta.dirname, 'src/renderer/viewer'),
  base: './',
  resolve: {
    alias: {
      '@core': resolve(import.meta.dirname, 'src/core'),
      '@renderer': resolve(import.meta.dirname, 'src/renderer/src'),
      '@shared': resolve(import.meta.dirname, 'src/shared')
    }
  },
  plugins: [react(), ...licenses.plugins()],
  worker: { format: 'es', plugins: licenses.workerPlugins },
  build: {
    // CELESTORY_VIEWER_OUT: another output folder (e2e builds into out/e2e/viewer), relative to the repository root
    outDir: resolve(import.meta.dirname, process.env.CELESTORY_VIEWER_OUT || 'out/viewer'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 8000,
    rollupOptions: { input: resolve(import.meta.dirname, 'src/renderer/viewer/index.html') }
  }
})
