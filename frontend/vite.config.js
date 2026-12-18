/* global process */
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { zipSync } from 'fflate'

// Every build gets an id. The running app compares it with the id in /version.json on the server:
// when they differ, a newer version has been deployed. Render exposes the commit being built.
const BUILD_ID = (process.env.RENDER_GIT_COMMIT || '').slice(0, 12) || Date.now().toString(36)

/**
 * Live updates for the Android app.
 * After `vite build` this writes two files next to the site:
 *   app-bundle.zip  the whole site as one zip (index.html at its root), which the app downloads
 *   version.json    { version, bundleUrl, checksum } so the app knows whether it is out of date
 * Both are served by the same static host as the website, so no third-party update service is involved.
 */
function liveUpdateFiles() {
  let outDir = 'dist'
  return {
    name: 'vibeme-live-update-files',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      const files = {}
      const walk = (dir) => {
        for (const name of readdirSync(dir).sort()) {
          const full = join(dir, name)
          if (statSync(full).isDirectory()) walk(full)
          else files[relative(outDir, full).split('\\').join('/')] = new Uint8Array(readFileSync(full))
        }
      }
      walk(outDir)
      // Never package a previous bundle or manifest inside the new one.
      delete files['app-bundle.zip']
      delete files['version.json']

      const zip = zipSync(files, { level: 9 })
      writeFileSync(join(outDir, 'app-bundle.zip'), zip)
      const checksum = createHash('sha256').update(zip).digest('hex')
      writeFileSync(
        join(outDir, 'version.json'),
        JSON.stringify({ version: BUILD_ID, bundleUrl: 'app-bundle.zip', checksum }, null, 2) + '\n',
      )
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), liveUpdateFiles()],
  define: {
    __APP_BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  server: {
    host: true,
  }
})
