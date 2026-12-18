/**
 * Celestory Server on Cloudflare Workers: the handler from core.mjs over Workers KV (store-kv.mjs). Deploy with
 * wrangler.toml in this folder (see README.md, "Cloudflare Workers"). Each request reads the site state from KV and
 * runs the same handler as the Node server through a small request/response adapter. The viewer's own files
 * (/d/<slug>/assets/…, the same for every dashboard) are kept in Cloudflare's edge cache.
 */
import { Buffer } from 'node:buffer'
import { createHandler } from './core.mjs'
import { createKvStore } from './store-kv.mjs'
import { parseAllowed } from './auth.mjs'

/** A Node-style request over a fetch Request: method, url, lower-case headers, the visitor's address, the body. */
export function nodeRequest(request) {
  const url = new URL(request.url)
  const headers = {}
  for (const [k, v] of request.headers) headers[k] = v
  if (!headers['x-forwarded-proto']) headers['x-forwarded-proto'] = url.protocol.replace(':', '')
  return {
    method: request.method,
    url: url.pathname + url.search,
    headers,
    socket: { remoteAddress: request.headers.get('cf-connecting-ip') ?? '' },
    async *[Symbol.asyncIterator]() {
      if (!request.body) return
      const reader = request.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return
        yield Buffer.from(value.buffer, value.byteOffset, value.byteLength)
      }
    }
  }
}

/** A Node-style response that resolves to a fetch Response once ended. */
export function nodeResponse() {
  let resolve
  const done = new Promise((r) => (resolve = r))
  const headers = new Headers()
  const set = (k, v) => {
    headers.delete(k)
    for (const x of Array.isArray(v) ? v : [v]) headers.append(k, String(x))
  }
  const res = {
    statusCode: 200,
    headersSent: false,
    setHeader: set,
    writeHead(status, h = {}) {
      res.statusCode = status
      for (const [k, v] of Object.entries(h)) if (v !== undefined) set(k, v)
      res.headersSent = true
      return res
    },
    end(body) {
      res.headersSent = true
      const empty = body === undefined || body === '' || [204, 301, 302, 303, 304].includes(res.statusCode)
      resolve(new Response(empty ? null : body, { status: res.statusCode, headers }))
    }
  }
  return { res, done }
}

/** Bindings and variables set up while the server was named Lumen (LUMEN_KV, LUMEN_SERVER_*) still work. */
export function celestoryEnv(env) {
  const out = { ...env }
  for (const [k, v] of Object.entries(env)) if (k.startsWith('LUMEN_') && out[`CELESTORY_${k.slice(6)}`] === undefined) out[`CELESTORY_${k.slice(6)}`] = v
  return out
}

export function workerOptions(env) {
  return {
    token: env.CELESTORY_SERVER_TOKEN || undefined,
    title: env.CELESTORY_SERVER_TITLE,
    listing: String(env.CELESTORY_SERVER_LISTING || 'on').toLowerCase() !== 'off',
    maxBytes: 100 * 1024 * 1024,
    secureCookies: true,
    trustProxy: false,
    googleServiceAccount: env.CELESTORY_SERVER_GOOGLE_SERVICE_ACCOUNT || undefined,
    google: {
      clientId: env.CELESTORY_SERVER_GOOGLE_CLIENT_ID,
      clientSecret: env.CELESTORY_SERVER_GOOGLE_CLIENT_SECRET,
      publicUrl: env.CELESTORY_SERVER_PUBLIC_URL,
      allowed: parseAllowed(env.CELESTORY_SERVER_ALLOWED_EMAILS)
    }
  }
}

const ASSET = /^\/d\/[a-z0-9][a-z0-9-]{0,62}\/assets\//

export default {
  async fetch(request, rawEnv, ctx) {
    const env = celestoryEnv(rawEnv)
    if (!env.CELESTORY_SERVER_SECRET || env.CELESTORY_SERVER_SECRET.length < 32) return new Response('Set the CELESTORY_SERVER_SECRET secret (64 hex characters).', { status: 500 })
    const url = new URL(request.url)
    const cacheable = request.method === 'GET' && ASSET.test(url.pathname) && typeof caches !== 'undefined'
    if (cacheable) {
      const hit = await caches.default.match(request)
      if (hit) return hit
    }
    const store = await createKvStore(env.CELESTORY_KV, { secret: env.CELESTORY_SERVER_SECRET })
    const { handle } = createHandler({ ...workerOptions(env), legacyName: !rawEnv.CELESTORY_KV && !!rawEnv.LUMEN_KV, store, state: store.state() })
    const { res, done } = nodeResponse()
    await handle(nodeRequest(request), res)
    const response = await done
    if (cacheable && response.status === 200 && /\bpublic\b/.test(response.headers.get('cache-control') ?? '')) ctx.waitUntil(caches.default.put(request, response.clone()))
    return response
  }
}
