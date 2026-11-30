/**
 * Folder storage for Celestory Server (Docker, a NAS): <data>/dashboards/<slug>/site/* and meta.json, settings.json,
 * keys.json and secret.key.
 *
 * The store contract, shared with store-kv.mjs:
 *   readMeta(slug), allMeta(), writeMeta(slug, meta), removeDashboard(slug), saveSettings(obj), saveKeys(arr)
 *   putSite(slug, files: Map<path, Buffer>, meta)  writes the site and its meta (sets meta.bytes), replacing the old one
 *   readSiteFile(meta, path) → Buffer | null
 *   blobs (optional): { missing(hashes), put(hash, data), get(hash) }; with it, putSite gets Map<path, sha256>
 */
import { promises as fsp, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

const readJson = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback)

export function createFsStore(dataDir) {
  const root = join(dataDir, 'dashboards')
  try {
    mkdirSync(root, { recursive: true })
  } catch (e) {
    if (e?.code === 'EACCES') throw new Error(`Celestory Server cannot write to ${dataDir}. Give the user it runs as write access to that folder.`)
    throw e
  }
  const secretFile = join(dataDir, 'secret.key')
  if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString('hex'), { mode: 0o600 })
  const dir = (slug) => join(root, slug)

  async function readMeta(slug) {
    try {
      return JSON.parse(await fsp.readFile(join(dir(slug), 'meta.json'), 'utf8'))
    } catch {
      return null
    }
  }

  return {
    state: () => ({ secret: readFileSync(secretFile, 'utf8').trim(), settings: readJson(join(dataDir, 'settings.json'), {}), keys: readJson(join(dataDir, 'keys.json'), []) }),
    readMeta,
    async allMeta() {
      const out = []
      for (const name of await fsp.readdir(root).catch(() => [])) {
        if (name.startsWith('.')) continue
        const m = await readMeta(name)
        if (m) out.push(m)
      }
      return out
    },
    writeMeta: (slug, meta) => fsp.writeFile(join(dir(slug), 'meta.json'), JSON.stringify(meta, null, 2)),
    removeDashboard: (slug) => fsp.rm(dir(slug), { recursive: true, force: true }),
    saveSettings: (s) => fsp.writeFile(join(dataDir, 'settings.json'), JSON.stringify(s, null, 2)),
    saveKeys: (k) => fsp.writeFile(join(dataDir, 'keys.json'), JSON.stringify(k, null, 2), { mode: 0o600 }),
    async putSite(slug, files, meta) {
      const staging = join(root, `.${slug}-${randomBytes(4).toString('hex')}`)
      let bytes = 0
      for (const [p, data] of files) {
        const target = join(staging, 'site', ...p.split('/'))
        await fsp.mkdir(join(target, '..'), { recursive: true })
        await fsp.writeFile(target, data)
        bytes += data.length
      }
      meta.bytes = bytes
      await fsp.writeFile(join(staging, 'meta.json'), JSON.stringify(meta, null, 2))
      const old = join(root, `.${slug}-old-${randomBytes(4).toString('hex')}`)
      if (existsSync(dir(slug))) await fsp.rename(dir(slug), old)
      await fsp.rename(staging, dir(slug))
      await fsp.rm(old, { recursive: true, force: true })
    },
    async readSiteFile(meta, rel) {
      try {
        return await fsp.readFile(join(dir(meta.slug), 'site', ...rel.split('/')))
      } catch {
        return null
      }
    }
  }
}
