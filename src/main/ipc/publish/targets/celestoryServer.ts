/**
 * Celestory Server (server/ in this repository): a self-hosted server for published dashboards. Each publish uploads
 * the site as a zip to `PUT /api/dashboards/<slug>`, with the dashboard's access (anyone with the link, or a password).
 * A server on Cloudflare Workers (health `upload: 'blobs'`) takes the files one by one instead, by SHA-256, and only
 * those it does not have yet; then the same PUT names each path's hash.
 * Settings: server URL. Secret: a key from "Sign in with Google" (../celestoryConnect.ts), or the server's CELESTORY_SERVER_TOKEN.
 */
import { createHash } from 'node:crypto'
import { zipSite, type SiteFiles } from '../site'
import { PublishError, requestJson, requireSecret, requireSetting, type DeployContext, type PublishTarget } from './common'

export interface CelestoryAccess {
  mode: 'public' | 'password' | 'users'
  password?: string
}

/** The server's base address: scheme added when missing, trailing slashes removed. */
export function celestoryServerBase(raw: string): string {
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`
  try {
    const u = new URL(withScheme)
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`
  } catch {
    throw new PublishError(`"${raw}" is not a server address. Use something like http://nas.local:8080.`)
  }
}

export const celestoryServer: PublishTarget & {
  deployWithAccess: (...args: [...Parameters<PublishTarget['deploy']>, CelestoryAccess | undefined]) => ReturnType<PublishTarget['deploy']>
} = {
  async test(dest, site, ctx) {
    const base = celestoryServerBase(requireSetting(dest, 'url', 'The server address'))
    const token = requireSecret(dest, 'token', 'server token')
    const health = await requestJson<{ ok?: boolean; name?: string; product?: string; version?: string }>(ctx, 'Celestory Server', `${base}/api/health`).catch((e: unknown) => {
      throw e instanceof PublishError && e.status === 404 ? new PublishError(`${base} answers, but it is not a Celestory Server.`) : e
    })
    const celestory = health?.name === 'celestory-server' || health?.product === 'celestory-server'
    if (!celestory && health?.name === 'lumen-server') throw new PublishError(`${base} runs Lumen Server, from before the rename to Celestory. Update it to Celestory Server (server/README.md in the Celestory repository) and try again.`)
    if (!celestory) throw new PublishError(`${base} answers, but it is not a Celestory Server.`)
    const list = await requestJson<Array<{ slug: string }>>(ctx, 'Celestory Server', `${base}/api/dashboards`, { headers: { authorization: `Bearer ${token}` } })
    const exists = site ? list.some((d) => d.slug === site) : false
    const me = await requestJson<{ email?: string | null }>(ctx, 'Celestory Server', `${base}/api/me`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null)
    return `Connected to Celestory Server ${health.version ?? ''}${me?.email ? ` as ${me.email}` : ''} (${list.length} dashboard${list.length === 1 ? '' : 's'}).${site ? (exists ? ` Publishing replaces ${site}.` : ` ${site} will be created.`) : ''}`
  },

  deploy(dest, site, files, title, ctx) {
    return celestoryServer.deployWithAccess(dest, site, files, title, ctx, undefined)
  },

  async deployWithAccess(dest, site, files, _title, ctx, access) {
    const base = celestoryServerBase(requireSetting(dest, 'url', 'The server address'))
    const token = requireSecret(dest, 'token', 'server token')
    ctx.progress({ message: `Uploading to ${base}`, fraction: 0.3 })
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, 'content-type': 'application/zip' }
    if (access) {
      headers['x-celestory-access'] = access.mode
      if (access.mode === 'password' && access.password) headers['x-celestory-password'] = Buffer.from(access.password, 'utf8').toString('base64')
    }
    const health = await requestJson<{ upload?: string }>(ctx, 'Celestory Server', `${base}/api/health`).catch(() => null)
    let body: Blob
    if (health?.upload === 'blobs') {
      const map = await uploadBlobs(base, token, files, ctx)
      headers['content-type'] = 'application/json'
      body = new Blob([JSON.stringify({ files: map })], { type: 'application/json' })
    } else {
      body = new Blob([zipSite(files) as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
    }
    ctx.progress({ message: `Publishing on ${base}`, fraction: 0.9 })
    const out = await requestJson<{ url: string }>(ctx, 'Celestory Server', `${base}/api/dashboards/${encodeURIComponent(site)}`, { method: 'PUT', headers, body })
    return { url: new URL(out.url, `${base}/`).href }
  }
}

/** Uploads the files the server does not have yet, four at a time. Returns path → SHA-256. */
async function uploadBlobs(base: string, token: string, files: SiteFiles, ctx: DeployContext): Promise<Record<string, string>> {
  const map: Record<string, string> = {}
  const byHash = new Map<string, Uint8Array>()
  for (const [p, data] of Object.entries(files)) {
    const h = createHash('sha256').update(data).digest('hex')
    map[p] = h
    byHash.set(h, data)
  }
  const auth = { authorization: `Bearer ${token}` }
  const { missing } = await requestJson<{ missing: string[] }>(ctx, 'Celestory Server', `${base}/api/blobs/missing`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ hashes: [...byHash.keys()] })
  })
  let done = 0
  const queue = [...missing]
  const worker = async (): Promise<void> => {
    for (let h = queue.shift(); h; h = queue.shift()) {
      const data = byHash.get(h)
      if (!data) continue
      await requestJson(ctx, 'Celestory Server', `${base}/api/blobs/${h}`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/octet-stream' }, body: new Blob([data as Uint8Array<ArrayBuffer>]) })
      done++
      ctx.progress({ message: `Uploading files (${done} of ${missing.length})`, fraction: 0.3 + 0.6 * (done / Math.max(1, missing.length)) })
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return map
}
