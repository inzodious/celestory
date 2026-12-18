import { describe, expect, it, beforeEach } from 'vitest'
import { createHash } from 'node:crypto'
import { zipSync, strToU8 } from 'fflate'
import worker from './worker.mjs'
import { exportToKv } from './kv-export.mjs'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const TOKEN = 'worker-token-0123456789'
const SECRET = 'ab'.repeat(32)

/** An in-memory stand-in for a Workers KV namespace (get / getWithMetadata / put / delete). */
function memoryKv() {
  const data = new Map()
  const read = (v, type) => {
    if (v === undefined) return null
    const bytes = typeof v === 'string' ? new TextEncoder().encode(v) : v
    if (type === 'json') return JSON.parse(new TextDecoder().decode(bytes))
    if (type === 'arrayBuffer') return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    if (type === 'stream') return new Blob([bytes]).stream()
    return new TextDecoder().decode(bytes)
  }
  const typeOf = (o) => (typeof o === 'string' ? o : o?.type ?? 'text')
  return {
    data,
    writes: 0,
    async get(k, o) {
      return read(data.get(k)?.value, typeOf(o))
    },
    async getWithMetadata(k, o) {
      const e = data.get(k)
      return { value: read(e?.value, typeOf(o)), metadata: e?.metadata ?? null }
    },
    async put(k, v, o = {}) {
      this.writes++
      data.set(k, { value: typeof v === 'string' ? v : new Uint8Array(v.buffer ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v), metadata: o.metadata ?? null })
    },
    async delete(k) {
      data.delete(k)
    }
  }
}

const files = (title, js = 'console.log(1)') => ({
  'index.html': strToU8('<!doctype html><html><body><div id="root"></div></body></html>'),
  'assets/app.js': strToU8(js),
  'report.wbi': new Uint8Array([1, 2, 3]),
  'previews/1.jpg': new Uint8Array([9, 9]),
  'celestory-publish.json': strToU8(JSON.stringify({ format: 'celestory-publish', title, pages: [{ name: 'p1', displayName: 'Overview' }], previews: [{ src: 'previews/1.jpg', page: 'p1', displayName: 'Overview' }] }))
})
const hex = (b) => createHash('sha256').update(b).digest('hex')

describe('Celestory Server on Workers', () => {
  let env
  let kv
  const call = (path, init = {}) => worker.fetch(new Request(`https://dash.example.com${path}`, init), env, { waitUntil() {} })
  const auth = { authorization: `Bearer ${TOKEN}` }

  async function publishBlobs(slug, site, headers = {}) {
    const map = Object.fromEntries(Object.entries(site).map(([p, b]) => [p, hex(b)]))
    const { missing } = await (await call('/api/blobs/missing', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ hashes: Object.values(map) }) })).json()
    for (const [p, b] of Object.entries(site)) if (missing.includes(map[p])) expect((await call(`/api/blobs/${map[p]}`, { method: 'PUT', headers: auth, body: b })).status).toBe(201)
    return call(`/api/dashboards/${slug}`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ files: map }) })
  }

  beforeEach(() => {
    kv = memoryKv()
    env = { CELESTORY_KV: kv, CELESTORY_SERVER_SECRET: SECRET, CELESTORY_SERVER_TOKEN: TOKEN, CELESTORY_SERVER_TITLE: 'Cloud dashboards' }
  })

  it('needs its secret', async () => {
    env.CELESTORY_SERVER_SECRET = ''
    expect((await call('/api/health')).status).toBe(500)
  })

  it('keeps working with the bindings and variables named while it was Lumen Server', async () => {
    env = { LUMEN_KV: kv, LUMEN_SERVER_SECRET: SECRET, LUMEN_SERVER_TOKEN: TOKEN, LUMEN_SERVER_TITLE: 'Old dashboards' }
    expect((await publishBlobs('legacy', files('Legacy'))).status).toBe(201)
    expect(await (await call('/')).text()).toContain('Old dashboards')
    expect(await (await call('/api/health')).json()).toMatchObject({ name: 'lumen-server', product: 'celestory-server' })
  })

  it('says it takes blob uploads', async () => {
    expect(await (await call('/api/health')).json()).toMatchObject({ name: 'celestory-server', upload: 'blobs', signIn: 'token' })
  })

  it('publishes through blobs, serves the dashboard with its bar, and shares files between dashboards', async () => {
    let r = await publishBlobs('sales', files('Sales'))
    expect(r.status).toBe(201)
    expect(await r.json()).toMatchObject({ slug: 'sales', title: 'Sales', access: 'public', previews: [{ src: '/d/sales/previews/1.jpg' }] })
    r = await call('/d/sales/')
    expect(r.status).toBe(200)
    const html = await r.text()
    expect(html).toContain('id="celestory-bar"')
    expect(html).toContain('<div id="root">')
    r = await call('/d/sales/assets/app.js')
    expect(await r.text()).toBe('console.log(1)')
    expect(r.headers.get('cache-control')).toMatch(/immutable/)
    expect(r.headers.get('content-type')).toMatch(/javascript/)
    expect((await call('/d/sales/report.wbi')).status).toBe(200)
    expect(await (await call('/')).text()).toContain('Cloud dashboards')

    const before = [...kv.data.keys()].filter((k) => k.startsWith('blob:')).length
    expect((await publishBlobs('ops', files('Ops'))).status).toBe(201)
    // only celestory-publish.json differs
    expect([...kv.data.keys()].filter((k) => k.startsWith('blob:')).length).toBe(before + 1)
  })

  it('refuses a commit whose files were not uploaded, and blobs that do not match their hash', async () => {
    const site = files('Sales')
    const map = Object.fromEntries(Object.entries(site).map(([p, b]) => [p, hex(b)]))
    const r = await call('/api/dashboards/sales', { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ files: map }) })
    expect(r.status).toBe(409)
    expect((await r.json()).missing.length).toBe(5)
    expect((await call(`/api/blobs/${'0'.repeat(64)}`, { method: 'PUT', headers: auth, body: 'x' })).status).toBe(400)
    expect((await call(`/api/blobs/${hex(strToU8('x'))}`, { method: 'PUT', body: 'x' })).status).toBe(401)
  })

  it('still takes a zip, replaces a dashboard, keeps admin changes and deletes unused files', async () => {
    expect((await call('/api/dashboards/sales', { method: 'PUT', headers: { ...auth, 'content-type': 'application/zip' }, body: zipSync(files('Sales')) })).status).toBe(201)
    const index = JSON.parse(kv.data.get('index').value)
    index.dashboards.sales.custom = { featured: true, title: 'Sales (cloud)' }
    await kv.put('index', JSON.stringify(index))
    expect((await publishBlobs('sales', files('Sales', 'console.log(2)'))).status).toBe(200)
    expect(await (await call('/d/sales/assets/app.js')).text()).toBe('console.log(2)')
    expect(kv.data.has(`blob:${hex(strToU8('console.log(1)'))}`)).toBe(false)
    const list = await (await call('/api/public/dashboards')).json()
    expect(list[0]).toMatchObject({ slug: 'sales', title: 'Sales (cloud)', featured: true })
    expect((await call('/api/dashboards/sales', { method: 'DELETE', headers: auth })).status).toBe(200)
    expect((await call('/d/sales/')).status).toBe(404)
    expect([...kv.data.keys()].filter((k) => k.startsWith('blob:'))).toEqual([])
  })

  it('keeps users-only dashboards behind Google sign-in', async () => {
    env = { ...env, CELESTORY_SERVER_GOOGLE_CLIENT_ID: 'id', CELESTORY_SERVER_GOOGLE_CLIENT_SECRET: 's', CELESTORY_SERVER_PUBLIC_URL: 'https://dash.example.com', CELESTORY_SERVER_ALLOWED_EMAILS: 'owner@example.com' }
    expect((await publishBlobs('hr', files('HR'))).status).toBe(201)
    const r = await call('/d/hr/', { redirect: 'manual' })
    expect(r.status).toBe(302)
    expect(r.headers.get('location')).toMatch(/^\/auth\/login/)
    expect(await (await call('/')).text()).not.toContain('/d/hr/')
  })

  it('exports a folder data directory into KV entries the Worker serves', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'celestory-kv-export-'))
    const site = join(dir, 'dashboards', 'sales', 'site')
    mkdirSync(join(site, 'assets'), { recursive: true })
    for (const [p, b] of Object.entries(files('Sales'))) {
      mkdirSync(join(site, p, '..'), { recursive: true })
      writeFileSync(join(site, p), b)
    }
    writeFileSync(join(dir, 'dashboards', 'sales', 'meta.json'), JSON.stringify({ slug: 'sales', title: 'Sales', publishedAt: '2026-11-01T00:00:00Z', pages: [], previews: [], access: { mode: 'public' }, custom: { featured: true } }))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ theme: 'hemline' }))
    writeFileSync(join(dir, 'keys.json'), JSON.stringify([{ id: 'k1', hash: 'h', email: 'owner@example.com' }]))
    const entries = exportToKv(dir)
    for (const e of entries) await kv.put(e.key, e.base64 ? Buffer.from(e.value, 'base64') : e.value, e.metadata ? { metadata: e.metadata } : {})
    expect(await (await call('/d/sales/assets/app.js')).text()).toBe('console.log(1)')
    expect(JSON.parse(kv.data.get('state').value)).toMatchObject({ settings: { theme: 'hemline' }, keys: [{ id: 'k1' }] })
    expect((await (await call('/api/public/dashboards')).json())[0]).toMatchObject({ slug: 'sales', featured: true })
  })
})
