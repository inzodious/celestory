/**
 * Lumen, Celestory's former name, kept its settings in a `Lumen` folder next to Celestory's (`~/.config/Lumen` on
 * Linux, `%APPDATA%\Lumen` on Windows). On the first start without a Celestory folder, copy it over: recent files,
 * folder grants, saved credentials and local storage. Caches are left behind; Chromium rebuilds them.
 */
import { cpSync, existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const SKIP = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'ShaderCache', 'GrShaderCache', 'Crashpad', 'SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile'])

export function adoptLegacyProfile(userData: string): boolean {
  const legacy = join(dirname(userData), 'Lumen')
  if (existsSync(userData) || !existsSync(legacy)) return false
  try {
    cpSync(legacy, userData, { recursive: true, verbatimSymlinks: true, filter: (src) => src === legacy || !SKIP.has(basename(src)) })
    return true
  } catch {
    return false
  }
}
