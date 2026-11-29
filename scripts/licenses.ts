/**
 * Third-party license texts for bundled code. Vite bundles npm packages into the renderer and the dashboard viewer,
 * so their license files don't travel in node_modules the way the main process's dependencies do. This plugin lists
 * every package whose modules end up in a build and writes their license texts to one file next to the output
 * (`THIRD_PARTY_LICENSES.txt`), which ships inside the app and with every published dashboard.
 *
 * Use `plugins` for the build and `workerPlugins` for its workers: both feed one list, and the main build writes it.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

interface PackageInfo {
  name: string
  version: string
  license: string
  texts: string[]
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)([.-].*)?$/i

function packageRoot(id: string): string | null {
  const clean = id.replace(/^\0/, '').split('?')[0]!.replace(/\\/g, '/')
  const i = clean.lastIndexOf('/node_modules/')
  if (i < 0) return null
  const parts = clean.slice(i + '/node_modules/'.length).split('/')
  const n = parts[0]!.startsWith('@') ? 2 : 1
  if (parts.length < n) return null
  return clean.slice(0, i + '/node_modules/'.length) + parts.slice(0, n).join('/')
}

function licenseOf(pkg: Record<string, unknown>): string {
  const l = pkg['license'] ?? pkg['licenses']
  if (typeof l === 'string') return l
  if (Array.isArray(l)) return l.map((x) => (typeof x === 'string' ? x : String((x as { type?: string }).type ?? '?'))).join(' OR ')
  if (l && typeof l === 'object' && 'type' in l) return String((l as { type: unknown }).type)
  return 'not stated in package.json'
}

function readPackage(root: string): PackageInfo | null {
  const file = join(root, 'package.json')
  if (!existsSync(file)) return null
  const pkg = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  if (typeof pkg['name'] !== 'string') return null
  const texts = readdirSync(root)
    .filter((f) => LICENSE_FILE.test(f))
    .sort()
    .map((f) => readFileSync(join(root, f), 'utf8').trim())
    .filter(Boolean)
  return { name: pkg['name'], version: String(pkg['version'] ?? ''), license: licenseOf(pkg), texts }
}

function render(title: string, list: PackageInfo[]): string {
  const head = [
    `${title}`,
    '',
    'This file lists the open-source packages bundled into this build, with the license texts they ship.',
    'Fonts, icons and ported code are listed in THIRD_PARTY_NOTICES.md in the Celestory repository.',
    ''
  ]
  const body = list.map((p) => {
    const lines = ['-'.repeat(80), `${p.name} ${p.version}`, `License: ${p.license}`, '']
    if (p.texts.length) lines.push(...p.texts.flatMap((t) => [t, '']))
    else lines.push('The package ships no license file.', '')
    return lines.join('\n')
  })
  return [...head, ...body].join('\n')
}

export function thirdPartyLicenses(opts: { fileName?: string; title: string }): { plugins: () => Plugin[]; workerPlugins: () => Plugin[] } {
  const roots = new Set<string>()
  const collect = (name: string): Plugin => ({
    name,
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const out of Object.values(bundle)) {
        if (out.type !== 'chunk') continue
        const ids = (out as { moduleIds?: string[] }).moduleIds ?? Object.keys((out as { modules?: Record<string, unknown> }).modules ?? {})
        for (const id of ids) {
          const r = packageRoot(id)
          if (r) roots.add(r)
        }
      }
    }
  })
  const write: Plugin = {
    name: 'celestory-licenses-write',
    apply: 'build',
    enforce: 'post',
    generateBundle() {
      const seen = new Map<string, PackageInfo>()
      for (const r of roots) {
        const p = readPackage(r)
        if (p) seen.set(`${p.name}@${p.version}`, p)
      }
      const list = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
      this.emitFile({ type: 'asset', fileName: opts.fileName ?? 'THIRD_PARTY_LICENSES.txt', source: render(opts.title, list) })
    }
  }
  return {
    plugins: () => [collect('celestory-licenses-collect'), write],
    workerPlugins: () => [collect('celestory-licenses-collect-worker')]
  }
}
