import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
// @ts-expect-error plain ES module without types (server/ runs on Node alone)
import { createCelestoryServer } from '../../../../../server/server.mjs'
// @ts-expect-error plain ES module without types
import worker from '../../../../../server/worker.mjs'
import type { DestinationEntry } from '../destinations'
import type { SiteFiles } from '../site'
import { celestoryServer } from '../targets/celestoryServer'
import type { DeployContext } from '../targets/common'

const TOKEN = 'test-token-0123456789abcdef'
let server: Server
let base = ''

const ctx: DeployContext = { fetch: (url, init) => fetch(url, init), progress: () => undefined, sleep: async () => undefined }

function dest(token = TOKEN, url = base): DestinationEntry {
  return { id: 'd1', kind: 'celestory-server', name: 'Home', settings: { url }, secrets: { token }, updatedAt: 0 }
}

function site(title: string): SiteFiles {
  const enc = (s: string) => new TextEncoder().encode(s)
  return {
    'index.html': enc('<!doctype html><title>viewer</title>'),
    'assets/app.js': enc('console.log(1)'),
    'report.wbi': new Uint8Array([1, 2, 3]),
    'celestory-publish.json': enc(JSON.stringify({ format: 'celestory-publish', version: 1, title, pages: [{ name: 'p1', displayName: 'Page 1' }] }))
  }
}

beforeAll(async () => {
  server = createCelestoryServer({ dataDir: mkdtempSync(join(tmpdir(), 'celestory-srv-')), token: TOKEN })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => new Promise<void>((r) => server.close(() => r())))

describe('Celestory Server target', () => {
  it('checks the connection and the token', async () => {
    expect(await celestoryServer.test(dest(), 'sales', ctx)).toMatch(/Connected to Celestory Server .*0 dashboards.*sales will be created/)
    await expect(celestoryServer.test(dest('wrong-token-0123456789'), 'sales', ctx)).rejects.toThrow()
  })

  it('publishes a public dashboard and returns its address', async () => {
    const out = await celestoryServer.deployWithAccess(dest(), 'sales', site('Sales'), 'Sales', ctx, { mode: 'public' })
    expect(out.url).toBe(`${base}/d/sales/`)
    const page = await fetch(out.url)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('viewer')
    expect(await celestoryServer.test(dest(), 'sales', ctx)).toMatch(/Publishing replaces sales/)
  })

  it('protects a dashboard with a password and keeps it on republish', async () => {
    await celestoryServer.deployWithAccess(dest(), 'finance', site('Finance'), 'Finance', ctx, { mode: 'password', password: 'open sesame' })
    const locked = await fetch(`${base}/d/finance/celestory-publish.json`, { redirect: 'manual' })
    expect(locked.status).toBe(401)
    await celestoryServer.deploy(dest(), 'finance', site('Finance 2'), 'Finance 2', ctx)
    expect((await fetch(`${base}/d/finance/celestory-publish.json`, { redirect: 'manual' })).status).toBe(401)
    const login = await fetch(`${base}/d/finance/login`, { method: 'POST', body: new URLSearchParams({ password: 'open sesame' }), redirect: 'manual' })
    expect(login.status).toBe(303)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    const ok = await fetch(`${base}/d/finance/celestory-publish.json`, { headers: { cookie } })
    expect(ok.status).toBe(200)
    expect((await ok.json()).title).toBe('Finance 2')
    await celestoryServer.deployWithAccess(dest(), 'finance', site('Finance 3'), 'Finance 3', ctx, { mode: 'public' })
    expect((await fetch(`${base}/d/finance/celestory-publish.json`)).status).toBe(200)
  })

  it('accepts an address without a scheme or with a trailing slash, and explains a server that is not Celestory', async () => {
    expect(await celestoryServer.test(dest(TOKEN, `${base.replace('http://', '')}/`), undefined, ctx)).toMatch(/Connected/)
    const other = { ...ctx, fetch: async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }) }
    await expect(celestoryServer.test(dest(), undefined, other)).rejects.toThrow(/not a Celestory Server/)
  })
})

describe('Celestory Server target on Cloudflare Workers', () => {
  it('uploads only the files the server lacks, then publishes', async () => {
    const kv = new Map<string, { value: Uint8Array | string; metadata: unknown }>()
    const read = (v: Uint8Array | string | undefined, type: string): unknown => {
      if (v === undefined) return null
      const bytes = typeof v === 'string' ? new TextEncoder().encode(v) : v
      if (type === 'json') return JSON.parse(new TextDecoder().decode(bytes))
      if (type === 'arrayBuffer') return bytes.slice().buffer
      if (type === 'stream') return new Blob([bytes as Uint8Array<ArrayBuffer>]).stream()
      return new TextDecoder().decode(bytes)
    }
    const t = (o: unknown): string => (typeof o === 'string' ? o : ((o as { type?: string })?.type ?? 'text'))
    const CELESTORY_KV = {
      get: async (k: string, o?: unknown) => read(kv.get(k)?.value, t(o)),
      getWithMetadata: async (k: string, o?: unknown) => ({ value: read(kv.get(k)?.value, t(o)), metadata: kv.get(k)?.metadata ?? null }),
      put: async (k: string, v: string | Uint8Array, o: { metadata?: unknown } = {}) => void kv.set(k, { value: typeof v === 'string' ? v : new Uint8Array(v), metadata: o.metadata ?? null }),
      delete: async (k: string) => void kv.delete(k)
    }
    const env = { CELESTORY_KV, CELESTORY_SERVER_SECRET: 'cd'.repeat(32), CELESTORY_SERVER_TOKEN: TOKEN }
    const puts: string[] = []
    const cloud: DeployContext = {
      ...ctx,
      fetch: async (url, init) => {
        const req = new Request(String(url), init)
        if (req.method === 'PUT' && req.url.includes('/api/blobs/')) puts.push(req.url)
        return worker.fetch(req, env, { waitUntil: () => undefined })
      }
    }
    const d = dest(TOKEN, 'https://cloud.example.com')
    expect((await celestoryServer.deployWithAccess(d, 'sales', site('Sales'), 'Sales', cloud, { mode: 'public' })).url).toBe('https://cloud.example.com/d/sales/')
    expect(puts.length).toBe(4)
    puts.length = 0
    await celestoryServer.deployWithAccess(d, 'ops', site('Ops'), 'Ops', cloud, undefined)
    expect(puts.length).toBe(1)
    const page = await worker.fetch(new Request('https://cloud.example.com/d/ops/assets/app.js'), env, { waitUntil: () => undefined })
    expect(await page.text()).toBe('console.log(1)')
  })
})
