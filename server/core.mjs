/**
 * Celestory Server: hosts dashboards published from Celestory (File ▸ Publish ▸ Celestory Server).
 *
 *   GET  /                          list of dashboards (CELESTORY_SERVER_LISTING=off hides it)
 *   GET  /d/<slug>/…                a dashboard; password-protected ones ask for the password first
 *   POST /d/<slug>/login            password form
 *   GET  /api/health                { ok, name, version } (no sign-in)
 *   GET  /api/me                    who a Bearer token or key belongs to
 *   GET  /api/dashboards            list (Bearer: the server token, or a key from Google sign-in, see auth.mjs)
 *   PUT  /api/dashboards/<slug>     upload: the site as a zip; x-celestory-access: public | password | users, x-celestory-password
 *   DELETE /api/dashboards/<slug>   remove
 *
 *   POST /api/blobs/missing         { hashes: [sha256…] } → { missing: […] } (stores with content-addressed blobs: KV)
 *   PUT  /api/blobs/<sha256>        one site file, raw; then PUT /api/dashboards/<slug> as JSON { files: {path: sha256} }
 *
 * This module is the request handling only. Storage comes from a store: store-fs.mjs (folders, server.mjs, Docker)
 * or store-kv.mjs (Cloudflare Workers KV, worker.mjs). No dependencies: Node's crypto and zlib (nodejs_compat on
 * Workers).
 */
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { extname } from 'node:path'
import { Buffer } from 'node:buffer'
import { isSafePath, readZip } from './zip.mjs'
import { createAuth } from './auth.mjs'
import { createAdmin } from './admin.mjs'
import { homePage, readPreviews, collectionsPage, collectionPage, detailPage, passwordPage, paletteIndex } from './home.mjs'
import { cardPage, esc as uiEsc, ICON, THEMES } from './ui.mjs'
import { readGrid, readMeta as readSheetMeta, serviceAccountFetch, SheetsError, validSpreadsheetId, writeCell } from './sheets.mjs'

export const VERSION = '1.3.0'
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/
const COOKIE_DAYS = 30
const HASH = /^[0-9a-f]{64}$/
// service account sign-ins outlive one request (a Worker builds the handler per request)
const sheetAccounts = new Map()
function sheetsFetchFor(json, fetchImpl) {
  if (!json) return null
  const key = String(json)
  if (!sheetAccounts.has(key)) sheetAccounts.set(key, serviceAccountFetch(key, fetchImpl ? { fetch: fetchImpl } : {}))
  return sheetAccounts.get(key)
}
const sheetReads = new Map()
const sheetWrites = new Map()
const READ_CACHE_MS = 2000
const WRITES_PER_MINUTE = 60

const str = (v, max) => (typeof v === 'string' && v && v.length <= max ? v : null)

/** The manifest's `live` section, checked: what a published dashboard may read from and write to Google Sheets. */
export function sanitizeLive(live) {
  if (!live || typeof live !== 'object') return undefined
  const tables = (Array.isArray(live.tables) ? live.tables : []).map((t) => str(t, 200)).filter(Boolean).slice(0, 50)
  const sheets = (Array.isArray(live.sheets) ? live.sheets : [])
    .filter((x) => validSpreadsheetId(x?.spreadsheetId))
    .slice(0, 20)
    .map((x) => ({ spreadsheetId: x.spreadsheetId, ranges: (Array.isArray(x.ranges) ? x.ranges : []).map((r) => str(r, 300)).filter(Boolean).slice(0, 50) }))
  const writeBack = (Array.isArray(live.writeBack) ? live.writeBack : [])
    .filter((w) => validSpreadsheetId(w?.spreadsheetId) && sheets.some((x) => x.spreadsheetId === w.spreadsheetId) && str(w.sheet, 300) && str(w.keyColumn, 300))
    .slice(0, 50)
    .map((w) => ({ spreadsheetId: w.spreadsheetId, sheet: w.sheet, keyColumn: w.keyColumn, columns: (Array.isArray(w.columns) ? w.columns : []).map((c) => str(c, 300)).filter(Boolean).slice(0, 50) }))
    .filter((w) => w.columns.length)
  if (!tables.length || !sheets.length) return undefined
  const seconds = Math.round(Number(live.refreshSeconds))
  return { tables, sheets, writeBack, refreshSeconds: Number.isFinite(seconds) ? Math.min(3600, Math.max(5, seconds)) : 10 }
}

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex')
// lumen-publish.json: sites published by Lumen, Celestory's former name
const manifestName = (files) => (files.has('celestory-publish.json') ? 'celestory-publish.json' : files.has('lumen-publish.json') ? 'lumen-publish.json' : null)

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.wbi': 'application/octet-stream'
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  return x.length === y.length && timingSafeEqual(x, y)
}

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: scryptSync(String(password), salt, 32).toString('hex') }
}

function checkPassword(password, access) {
  if (!access?.salt || !access?.hash) return false
  return safeEqual(scryptSync(String(password), access.salt, 32).toString('hex'), access.hash)
}

export function parseCookies(header) {
  const out = {}
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }
  return out
}

/** The page shell shared by the listing and the password form. */
export function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="generator" content="Celestory Server"><title>${esc(title)}</title><style>
:root{--fg:#252423;--fg3:#605e5c;--bg:#f3f2f1;--card:#fff;--line:#e1dfdd;--accent:#117865}
@media (prefers-color-scheme:dark){:root{--fg:#f3f2f1;--fg3:#c8c6c4;--bg:#1b1a19;--card:#252423;--line:#3b3a39;--accent:#4fb7a4}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 'Segoe UI','Selawik','Open Sans',system-ui,sans-serif}
main{max-width:960px;margin:0 auto;padding:32px 16px}h1{font-size:22px;font-weight:600;margin:0 0 20px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
a.card{display:block;padding:16px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:inherit;text-decoration:none}
a.card:hover{border-color:var(--accent)}.t{font-weight:600;font-size:15px;margin-bottom:4px}.m{color:var(--fg3);font-size:12px}
.empty{color:var(--fg3)}form{max-width:360px;padding:20px;border:1px solid var(--line);border-radius:8px;background:var(--card)}
label{display:block;font-weight:600;margin-bottom:6px}input{width:100%;padding:8px;border:1px solid var(--line);border-radius:4px;font:inherit;background:var(--card);color:var(--fg)}
button{margin-top:12px;padding:8px 16px;border:0;border-radius:4px;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}.err{color:#d13438;margin-top:8px}a.acct{float:right;color:var(--accent);text-decoration:none;font-weight:600}
</style></head><body><main>${body}</main></body></html>`
}

const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^::1$/, /^f[cd][0-9a-f]{2}:/i, /^fe80:/i]

/** True for loopback and private-network addresses (where a reverse proxy or tunnel connector runs). */
export function isPrivateAddress(addr) {
  const a = String(addr ?? '').replace(/^::ffff:/i, '')
  return PRIVATE.some((re) => re.test(a))
}

/**
 * The visitor's address. Behind a reverse proxy or a Cloudflare Tunnel every request comes from the proxy, so the
 * proxy's CF-Connecting-IP / X-Real-IP / X-Forwarded-For header is used instead: always with trustProxy true, never
 * with false, and with 'auto' (default) only when the request comes from a private address.
 */
export function clientAddress(req, trustProxy = 'auto') {
  const remote = req.socket.remoteAddress ?? ''
  const trusted = trustProxy === true || (trustProxy === 'auto' && isPrivateAddress(remote))
  if (!trusted) return remote
  const h = req.headers
  const forwarded = h['cf-connecting-ip'] ?? h['x-real-ip'] ?? String(h['x-forwarded-for'] ?? '').split(',')[0]
  return String(forwarded ?? '').trim() || remote
}

/**
 * The request handler: `handle(req, res)` over Node-style request and response objects. `opts.store` holds the data
 * (see store-fs.mjs for the contract) and `opts.state` what is read up front: { secret, settings, keys }.
 */
export function createHandler(opts) {
  const store = opts.store
  const state = opts.state
  const token = opts.token
  const maxBytes = opts.maxBytes ?? 200 * 1024 * 1024
  const listing = opts.listing !== false
  const siteTitle = opts.title || 'Dashboards'
  const now = opts.now ?? (() => Date.now())
  const trustProxy = opts.trustProxy ?? 'auto'
  const google = opts.google ?? {}
  const sheetsFetch = sheetsFetchFor(opts.googleServiceAccount, opts.fetch)
  const healthName = opts.legacyName ? 'lumen-server' : 'celestory-server'
  if (token && String(token).length < 16) throw new Error('CELESTORY_SERVER_TOKEN must be at least 16 characters.')
  if (!token && !(google.clientId && google.clientSecret && google.publicUrl))
    throw new Error('Set up Google sign-in (CELESTORY_SERVER_GOOGLE_CLIENT_ID, CELESTORY_SERVER_GOOGLE_CLIENT_SECRET, CELESTORY_SERVER_PUBLIC_URL) or CELESTORY_SERVER_TOKEN.')
  const secret = state.secret
  const auth = createAuth({ keys: state.keys, saveKeys: (k) => store.saveKeys(k), secret, clientId: google.clientId, clientSecret: google.clientSecret, publicUrl: google.publicUrl, allowed: google.allowed ?? [], now, fetch: opts.fetch, secureCookies: opts.secureCookies })
  const failures = new Map()

  // site settings: the environment gives the defaults, the admin console (admin.mjs) saves changes in the store
  let saved = state.settings ?? {}
  function siteSettings() {
    return {
      title: saved.title || siteTitle,
      tagline: saved.tagline ?? '',
      accent: /^#[0-9a-f]{6}$/i.test(saved.accent ?? '') ? saved.accent : '',
      listing: saved.listing ?? listing,
      theme: THEMES[saved.theme] ? saved.theme : 'celestory',
      defaultAccess: ['public', 'users'].includes(saved.defaultAccess) ? saved.defaultAccess : auth.enabled ? 'users' : 'public'
    }
  }
  async function saveSettings(next) {
    saved = { ...saved, ...next }
    await store.saveSettings(saved)
  }

  const readMeta = (slug) => (SLUG.test(slug) ? store.readMeta(slug) : Promise.resolve(null))
  const allMeta = async () => (await store.allMeta()).filter((m) => m && SLUG.test(m.slug ?? '')).sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)))
  const writeMeta = (slug, meta) => store.writeMeta(slug, meta)
  const removeDashboard = (slug) => store.removeDashboard(slug)
  /**
   * What a dashboard shows as: the published title and the admin console's changes (meta.custom), which republishing
   * keeps. `previews` are the page images saved at publish (home.mjs readPreviews), with `src` made absolute; they are served
   * behind the dashboard's own access.
   */
  function displayMeta(m) {
    const c = m.custom ?? {}
    return {
      slug: m.slug,
      title: c.title || m.title,
      publishedTitle: m.title,
      description: c.description ?? '',
      tags: Array.isArray(c.tags) ? c.tags : [],
      listed: c.listed !== false,
      featured: c.featured === true,
      order: Number.isFinite(c.order) ? c.order : 0,
      embed: { enabled: c.embed?.enabled === true, origins: Array.isArray(c.embed?.origins) ? c.embed.origins : [] },
      access: m.access?.mode ?? 'public',
      publishedAt: m.publishedAt,
      bytes: m.bytes,
      pages: m.pages ?? [],
      previews: (Array.isArray(m.previews) ? m.previews : []).filter((p) => p && typeof p.src === 'string').map((p) => ({ ...p, src: `/d/${m.slug}/${p.src}` })),
      url: `/d/${m.slug}/`
    }
  }
  const publicMeta = (m) => displayMeta(m)
  const byPlacement = (a, b) => Number(b.featured) - Number(a.featured) || a.order - b.order || String(b.publishedAt).localeCompare(String(a.publishedAt))

  // password cookies: expiry + HMAC over slug, expiry and the password hash (a new password signs everyone out)
  const sign = (slug, access, exp) => createHmac('sha256', secret).update(`${slug}|${exp}|${access.hash}`).digest('base64url')
  function cookieOk(req, slug, access) {
    const cookies = parseCookies(req.headers.cookie)
    const v = cookies[`celestory_${slug}`] ?? cookies[`lumen_${slug}`]
    if (!v) return false
    const [exp, mac] = v.split('.')
    return Number(exp) > now() && safeEqual(mac ?? '', sign(slug, access, exp))
  }

  function send(res, status, body, headers = {}) {
    res.writeHead(status, { 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', ...headers })
    res.end(body)
  }
  const json = (res, status, value) => send(res, status, JSON.stringify(value), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  /** The caller of an API request: the server token, or a key issued through Google sign-in. */
  const apiCaller = (req) => {
    const h = String(req.headers.authorization ?? '')
    if (token && h.startsWith('Bearer ') && safeEqual(h.slice(7), token)) return { email: null, via: 'token' }
    const k = auth.keyUser(req)
    return k ? { email: k.email, via: 'google' } : null
  }

  async function readBody(req, limit) {
    const chunks = []
    let size = 0
    for await (const c of req) {
      size += c.length
      if (size > limit) throw Object.assign(new Error('The upload is larger than this server accepts'), { status: 413 })
      chunks.push(c)
    }
    return Buffer.concat(chunks)
  }

  /** A whole site as a zip (every store), or as a list of blobs already uploaded (stores with `blobs`). */
  async function upload(req, res, slug) {
    const asBlobs = String(req.headers['content-type'] ?? '').startsWith('application/json')
    let files
    let manifest
    if (asBlobs) {
      if (!store.blobs) return json(res, 400, { error: 'This server takes uploads as a zip.' })
      let body
      try {
        body = JSON.parse((await readBody(req, 4 * 1024 * 1024)).toString('utf8'))
      } catch {
        return json(res, 400, { error: 'The upload is not valid JSON.' })
      }
      files = new Map()
      for (const [p, h] of Object.entries(body?.files ?? {})) {
        if (!isSafePath(p) || !HASH.test(String(h))) return json(res, 400, { error: `Bad file entry: ${p}` })
        files.set(p, String(h))
      }
      const manifestFile = manifestName(files)
      if (!files.has('index.html') || !manifestFile) return json(res, 400, { error: 'The upload is not a published Celestory dashboard (index.html or celestory-publish.json missing).' })
      const missing = await store.blobs.missing([...new Set(files.values())])
      if (missing.length) return json(res, 409, { error: 'Some files were not uploaded first.', missing })
      try {
        manifest = JSON.parse((await store.blobs.get(files.get(manifestFile))).toString('utf8'))
      } catch {
        return json(res, 400, { error: 'celestory-publish.json is not valid JSON.' })
      }
    } else {
      try {
        files = readZip(await readBody(req, maxBytes), maxBytes * 4)
      } catch (e) {
        return json(res, e?.status ?? 400, { error: e?.message ?? String(e) })
      }
      const manifestFile = manifestName(files)
      if (!files.has('index.html') || !manifestFile) return json(res, 400, { error: 'The upload is not a published Celestory dashboard (index.html or celestory-publish.json missing).' })
      try {
        manifest = JSON.parse(files.get(manifestFile).toString('utf8'))
      } catch {
        return json(res, 400, { error: 'celestory-publish.json is not valid JSON.' })
      }
      if (store.blobs) {
        // a content-addressed store takes the zip's files as blobs
        const hashed = new Map()
        for (const [p, data] of files) {
          const h = sha256Hex(data)
          if ((await store.blobs.missing([h])).length) await store.blobs.put(h, data)
          hashed.set(p, h)
        }
        files = hashed
      }
    }
    const prev = await readMeta(slug)
    const header = (name) => req.headers[`x-celestory-${name}`] ?? req.headers[`x-lumen-${name}`]
    const mode = String(header('access') ?? prev?.access?.mode ?? siteSettings().defaultAccess)
    if (mode !== 'public' && mode !== 'password' && mode !== 'users') return json(res, 400, { error: 'x-celestory-access must be public, password or users.' })
    if (mode === 'users' && !auth.enabled) return json(res, 400, { error: 'Google sign-in is not set up on this server, so a dashboard cannot be limited to approved accounts.' })
    let access = { mode: mode === 'users' ? 'users' : 'public' }
    if (mode === 'password') {
      const pw = header('password') ? Buffer.from(String(header('password')), 'base64').toString('utf8') : ''
      if (pw) access = { mode: 'password', ...hashPassword(pw) }
      else if (prev?.access?.mode === 'password' && prev.access.hash) access = prev.access
      else return json(res, 400, { error: 'Give a password for a password-protected dashboard.' })
    }
    const live = sanitizeLive(manifest.live)
    const meta = { slug, title: String(manifest.title || slug).slice(0, 200), publishedAt: new Date(now()).toISOString(), pages: Array.isArray(manifest.pages) ? manifest.pages.slice(0, 200) : [], previews: readPreviews(manifest, files), bytes: 0, access, ...(live ? { live } : {}), ...(prev?.custom ? { custom: prev.custom } : {}) }
    // the store writes the files next to the live copy and swaps, so viewers never see half a dashboard
    await store.putSite(slug, files, meta)
    return json(res, prev ? 200 : 201, publicMeta(meta))
  }

  function loginPage(slug, title, error, req) {
    const meta = { slug, title, access: { mode: 'password' } }
    return passwordPage({ ...chrome(req), d: { ...displayMeta(meta), title }, error })
  }

  /** Shared page context: site settings, the signed-in account, whether Google sign-in is set up. */
  function chrome(req) {
    return { site: siteSettings(), user: req ? auth.currentUser(req) : null, authEnabled: auth.enabled }
  }

  function notFound(req, res, title = 'Not found', text = 'There is nothing at this address.') {
    return send(res, 404, cardPage({ ...chrome(req), title, icon: 'info', body: `<h1>${uiEsc(title)}</h1><p>${uiEsc(text)}</p><div class="actions"><a class="btn" href="/">${ICON.back}All dashboards</a><button class="btn ghost" type="button" data-palette>${ICON.search}Search</button></div>` }), { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' })
  }

  /** The bar a dashboard served here gets above the report: back to the gallery, where it is, details, admin. */
  function backBar(req, meta) {
    const d = displayMeta(meta)
    const user = auth.currentUser(req)
    const site = siteSettings()
    const accent = /^#[0-9a-f]{6}$/i.test(site.accent) ? site.accent : THEMES[site.theme]?.accent ?? '#117865'
    const a = (href, label, extra = '') => `<a href="${href}"${extra}>${label}</a>`
    return `<style>html,body{height:100%}#root{height:calc(100% - 44px)!important}#celestory-bar{height:44px;display:flex;align-items:center;gap:6px;padding:0 10px;background:#111315;color:#e9e7e4;font:500 13px/1 'Segoe UI',system-ui,sans-serif;border-bottom:1px solid #ffffff14;box-sizing:border-box}#celestory-bar a{color:inherit;text-decoration:none;display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border-radius:7px;white-space:nowrap}#celestory-bar a:hover{background:#ffffff14}#celestory-bar svg{width:16px;height:16px;fill:currentColor}#celestory-bar .lb-home{font-weight:700}#celestory-bar .lb-home i{width:22px;height:22px;border-radius:6px;background:${accent};display:grid;place-items:center}#celestory-bar .lb-home i svg{width:13px;height:13px;fill:#fff}#celestory-bar .lb-sep{opacity:.35}#celestory-bar .lb-t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;color:#fff;font-weight:600;padding:0 4px}#celestory-bar .lb-sp{flex:1}@media (max-width:640px){#celestory-bar .lb-hide{display:none}}</style>
<nav id="celestory-bar" aria-label="Celestory Server">${a('/', `<i>${ICON.logo}</i><span class="lb-hide">${uiEsc(site.title)}</span>`, ' class="lb-home" title="All dashboards"')}<span class="lb-sep">/</span>${d.tags[0] ? `${a(`/c/${encodeURIComponent(d.tags[0].toLowerCase())}`, uiEsc(d.tags[0]), ' class="lb-hide"')}<span class="lb-sep lb-hide">/</span>` : ''}<span class="lb-t">${uiEsc(d.title)}</span><span class="lb-sp"></span>${a(`/dashboards/${d.slug}`, `${ICON.info}<span class="lb-hide">Details</span>`)}${user ? a(`/admin/d/${d.slug}`, `${ICON.edit}<span class="lb-hide">Edit</span>`) : ''}${a('/', `${ICON.back}<span class="lb-hide">All dashboards</span>`)}</nav>`
  }

  async function login(req, res, slug, meta) {
    const key = `${clientAddress(req, trustProxy)}|${slug}`
    const f = failures.get(key)
    if (f && f.count >= 10 && now() - f.at < 15 * 60 * 1000) return send(res, 429, loginPage(slug, displayMeta(meta).title, 'Too many attempts. Try again in 15 minutes.', req), { 'content-type': 'text/html; charset=utf-8' })
    const body = (await readBody(req, 4096)).toString('utf8')
    const password = new URLSearchParams(body).get('password') ?? ''
    if (!checkPassword(password, meta.access)) {
      failures.set(key, { count: (f && now() - f.at < 15 * 60 * 1000 ? f.count : 0) + 1, at: now() })
      return send(res, 401, loginPage(slug, displayMeta(meta).title, 'That password is not right.', req), { 'content-type': 'text/html; charset=utf-8' })
    }
    failures.delete(key)
    const exp = String(now() + COOKIE_DAYS * 86400000)
    const secure = opts.secureCookies || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''
    send(res, 303, '', { location: `/d/${slug}/`, 'set-cookie': `celestory_${slug}=${exp}.${sign(slug, meta.access, exp)}; Path=/d/${slug}/; Max-Age=${COOKIE_DAYS * 86400}; HttpOnly; SameSite=Lax${secure}` })
  }

  /** Which sites may show a dashboard in an iframe: this server only, unless embedding is on for a public dashboard. */
  function frameHeaders(meta) {
    const d = displayMeta(meta)
    const origins = d.access === 'public' && d.embed.enabled ? (d.embed.origins.length ? d.embed.origins.join(' ') : '*') : ''
    return { 'content-security-policy': `frame-ancestors 'self'${origins ? ` ${origins}` : ''}` }
  }

  async function serveDashboard(req, res, slug, rest) {
    const meta = await readMeta(slug)
    if (!meta) return notFound(req, res, 'Dashboard not found', 'It may have been removed or renamed.')
    if (rest === 'login' && req.method === 'POST' && meta.access?.mode === 'password') return login(req, res, slug, meta)
    if (meta.access?.mode === 'users' && !auth.currentUser(req)) {
      if (!auth.enabled) return notFound(req, res, 'Dashboard not found', 'It may have been removed or renamed.')
      if (rest === '' || rest === 'index.html') return auth.loginRedirect(res, { send }, `/d/${slug}/`)
      return json(res, 401, { error: 'Sign in with Google first.' })
    }
    if (meta.access?.mode === 'password' && !cookieOk(req, slug, meta.access) && !auth.currentUser(req)) {
      if (rest === '' || rest === 'index.html') return send(res, 200, loginPage(slug, displayMeta(meta).title, '', req), { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      return json(res, 401, { error: 'Sign in to this dashboard first.' })
    }
    if (rest.startsWith('api/sheets/')) return sheetsRoute(req, res, meta, rest)
    const rel = rest === '' ? 'index.html' : rest
    if (!isSafePath(rel)) return send(res, 400, 'Bad path')
    let data = await store.readSiteFile(meta, rel)
    if (!data) return send(res, 404, 'Not found', { 'content-type': 'text/plain; charset=utf-8' })
    if (rel === 'index.html' && new URL(req.url ?? '/', 'http://x').searchParams.get('embed') !== '1') {
      // not inside another site's iframe: the server's own navigation above the report
      const page = data.toString('utf8')
      const bar = backBar(req, meta)
      data = Buffer.from(/<body[^>]*>/i.test(page) ? page.replace(/<body[^>]*>/i, (m) => `${m}${bar}`) : page.replace(/^(<!doctype[^>]*>)?/i, (m) => `${m}${bar}`))
    }
    const immutable = rel.startsWith('assets/')
    send(res, 200, req.method === 'HEAD' ? '' : data, {
      ...frameHeaders(meta),
      'content-type': TYPES[extname(rel).toLowerCase()] ?? 'application/octet-stream',
      'content-length': String(data.length),
      'cache-control': meta.access?.mode === 'password' || meta.access?.mode === 'users' ? 'private, no-cache' : immutable ? 'public, max-age=31536000, immutable' : 'no-cache'
    })
  }

  /**
   * Google Sheets for a live dashboard, with the server's service account (the visitor already passed the
   * dashboard's access check):
   *   GET  /d/<slug>/api/sheets/<id>[?range=<range>]   the spreadsheet's sheets, or a range's grid (declared ranges only)
   *   POST /d/<slug>/api/sheets/<id>/write             { sheet, keyColumn, key, column, value }: one checkbox cell
   * Writing needs a signed-in, approved Google account, a same-origin request, and a column the dashboard declared.
   */
  async function sheetsRoute(req, res, meta, rest) {
    const m = /^api\/sheets\/([^/]+)(\/write)?$/.exec(rest)
    const noStore = { 'cache-control': 'no-store' }
    const fail = (status, error) => json(res, status, { error }, noStore)
    if (!m || !validSpreadsheetId(m[1])) return fail(404, 'Unknown spreadsheet route.')
    const id = m[1]
    const declared = meta.live?.sheets?.find((x) => x.spreadsheetId === id)
    if (!declared) return fail(404, 'This dashboard does not read that spreadsheet.')
    if (!sheetsFetch) return fail(503, 'This server has no Google service account (CELESTORY_SERVER_GOOGLE_SERVICE_ACCOUNT), so it cannot read Google Sheets.')
    try {
      if (!m[2]) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'Use GET.')
        const range = new URL(req.url ?? '/', 'http://x').searchParams.get('range')
        if (range !== null && !declared.ranges.includes(range)) return fail(403, 'This dashboard does not read that range.')
        const key = `${id}|${range ?? ''}`
        const hit = sheetReads.get(key)
        if (hit && now() - hit.at < READ_CACHE_MS) return json(res, 200, hit.body, noStore)
        const body = range === null ? await readSheetMeta(sheetsFetch, id) : await readGrid(sheetsFetch, id, range)
        sheetReads.set(key, { at: now(), body })
        if (sheetReads.size > 200) sheetReads.delete(sheetReads.keys().next().value)
        return json(res, 200, body, noStore)
      }
      if (req.method !== 'POST') return fail(405, 'Use POST.')
      const user = auth.currentUser(req)
      if (!user) return fail(401, auth.enabled ? 'Sign in with Google, with an approved account, to make changes.' : 'Changes need Google sign-in on this server.')
      const origin = req.headers.origin
      const host = req.headers['x-forwarded-host'] ?? req.headers.host
      if (!origin || !host || new URL(origin).host !== String(host)) return fail(403, 'Changes must come from the dashboard itself.')
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return fail(415, 'Send JSON.')
      let body
      try {
        body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8'))
      } catch {
        return fail(400, 'The request is not valid JSON.')
      }
      const target = meta.live.writeBack?.find((w) => w.spreadsheetId === id && w.sheet === body?.sheet && w.keyColumn === body?.keyColumn && w.columns.includes(body?.column))
      if (!target) return fail(403, 'This dashboard does not write to that column.')
      if (typeof body.value !== 'boolean') return fail(400, 'Only true or false can be written back.')
      if (!['string', 'number', 'boolean'].includes(typeof body.key) || String(body.key).length > 2000) return fail(400, 'The row key is missing.')
      const who = String(user.email ?? '').toLowerCase()
      const recent = (sheetWrites.get(who) ?? []).filter((t) => now() - t < 60_000)
      if (recent.length >= WRITES_PER_MINUTE) return fail(429, 'Too many changes in a minute. Wait a moment and try again.')
      sheetWrites.set(who, [...recent, now()])
      const out = await writeCell(sheetsFetch, { spreadsheetId: id, sheet: target.sheet, keyColumn: target.keyColumn, key: body.key, column: body.column, value: body.value })
      for (const k of [...sheetReads.keys()]) if (k.startsWith(`${id}|`)) sheetReads.delete(k)
      return json(res, 200, { ...out, by: who }, noStore)
    } catch (e) {
      const status = e instanceof SheetsError ? e.status : 502
      return fail(status, e?.message ?? String(e))
    }
  }

  /** Dashboards a home-page visitor may see listed: approved-accounts-only ones only when signed in. */
  async function listedFor(req) {
    const user = auth.currentUser(req)
    return (await allMeta())
      .filter((m) => (m.access?.mode !== 'users' || user) && m.custom?.listed !== false)
      .map(displayMeta)
      .sort(byPlacement)
  }

  async function index(req, res) {
    const site = siteSettings()
    if (!site.listing && !auth.currentUser(req)) return notFound(req, res, site.title, 'Dashboards here are shared by their own address.')
    send(res, 200, homePage({ ...chrome(req), dashboards: await listedFor(req) }), { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', vary: 'cookie' })
  }

  async function collectionsRoute(req, res, tag) {
    const site = siteSettings()
    if (!site.listing && !auth.currentUser(req)) return notFound(req, res)
    const all = await listedFor(req)
    if (tag === undefined) return send(res, 200, collectionsPage({ ...chrome(req), dashboards: all }), { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', vary: 'cookie' })
    const ds = all.filter((d) => d.tags.some((t) => t.toLowerCase() === tag.toLowerCase()))
    const name = ds[0]?.tags.find((t) => t.toLowerCase() === tag.toLowerCase()) ?? tag
    return send(res, ds.length ? 200 : 404, collectionPage({ ...chrome(req), dashboards: ds, all, tag: name }), { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', vary: 'cookie' })
  }

  async function detailRoute(req, res, slug) {
    const meta = SLUG.test(slug) ? await readMeta(slug) : null
    const user = auth.currentUser(req)
    if (!meta || (meta.access?.mode === 'users' && !user)) return notFound(req, res, 'Dashboard not found', 'It may have been removed, renamed or kept private.')
    const d = displayMeta(meta)
    const canOpen = d.access === 'public' || !!user || (d.access === 'password' && cookieOk(req, slug, meta.access))
    send(res, 200, detailPage({ ...chrome(req), d, all: await listedFor(req), canOpen }), { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', vary: 'cookie' })
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = decodeURIComponent(url.pathname)
    if (path === '/api/health') return json(res, 200, { ok: true, name: healthName, product: 'celestory-server', version: VERSION, signIn: auth.enabled ? 'google' : 'token', upload: store.blobs ? 'blobs' : 'zip', sheets: !!sheetsFetch })
    if (await auth.handle(req, res, path, url, { send, readBody, render: (title, body, o = {}) => (o.admin ? admin.page(req, { title, body, ...o }) : cardPage({ ...chrome(req), title, body, icon: o.icon ?? 'info' })) })) return
    if (path === '/api/public/dashboards') {
      // for other sites (a portfolio): public, listed dashboards with their embed addresses
      const base = google.publicUrl ? String(google.publicUrl).replace(/\/+$/, '') : ''
      const list = (await allMeta())
        .map(displayMeta)
        .filter((d) => d.access === 'public' && d.listed)
        .sort(byPlacement)
        .map(({ slug, title, description, tags, featured, publishedAt, pages, previews, url, embed }) => ({ slug, title, description, tags, featured, publishedAt, pages: pages.length, url: `${base}${url}`, preview: previews[0] ? `${base}${previews[0].src}` : null, embedUrl: embed.enabled ? `${base}${url}?embed=1` : null }))
      return send(res, 200, JSON.stringify(list), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=60', 'access-control-allow-origin': '*' })
    }
    if (path === '/admin' || path.startsWith('/admin/')) return admin.handle(req, res, path, url)
    if (path.startsWith('/api/')) {
      const caller = apiCaller(req)
      if (!caller) return json(res, 401, { error: auth.enabled ? 'Sign in with Google from Celestory again: this computer is not connected.' : 'Sign in with the server token.' })
      if (path === '/api/me') return json(res, 200, caller)
      if (path === '/api/dashboards' && req.method === 'GET') return json(res, 200, (await allMeta()).map(publicMeta))
      if (store.blobs && path === '/api/blobs/missing' && req.method === 'POST') {
        let hashes
        try {
          hashes = JSON.parse((await readBody(req, 4 * 1024 * 1024)).toString('utf8'))?.hashes
        } catch {
          hashes = null
        }
        if (!Array.isArray(hashes) || !hashes.every((h) => HASH.test(String(h)))) return json(res, 400, { error: 'Send { hashes: [sha256 hex…] }.' })
        return json(res, 200, { missing: await store.blobs.missing([...new Set(hashes.map(String))]) })
      }
      const b = /^\/api\/blobs\/([0-9a-f]{64})$/.exec(path)
      if (store.blobs && b && req.method === 'PUT') {
        const data = await readBody(req, store.blobs.maxBytes ?? maxBytes)
        if (sha256Hex(data) !== b[1]) return json(res, 400, { error: 'The file does not match its hash.' })
        await store.blobs.put(b[1], data)
        return json(res, 201, { ok: true })
      }
      const m = /^\/api\/dashboards\/([^/]+)$/.exec(path)
      if (m) {
        if (!SLUG.test(m[1])) return json(res, 400, { error: 'A dashboard name uses lower-case letters, digits and hyphens (up to 63).' })
        if (req.method === 'PUT') return upload(req, res, m[1])
        if (req.method === 'GET') {
          const meta = await readMeta(m[1])
          return meta ? json(res, 200, publicMeta(meta)) : json(res, 404, { error: 'No such dashboard.' })
        }
        if (req.method === 'DELETE') {
          if (!(await readMeta(m[1]))) return json(res, 404, { error: 'No such dashboard.' })
          await removeDashboard(m[1])
          return json(res, 200, { ok: true })
        }
      }
      return json(res, 404, { error: 'Unknown API route.' })
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') return send(res, 405, 'Method not allowed')
    if (path === '/' || path === '/index.html') return index(req, res)
    if (path === '/collections' || path === '/collections/') return collectionsRoute(req, res)
    const c = /^\/c\/([^/]+)\/?$/.exec(path)
    if (c) return collectionsRoute(req, res, c[1])
    const dd = /^\/dashboards\/([^/]+)\/?$/.exec(path)
    if (dd) return detailRoute(req, res, dd[1])
    const d = /^\/d\/([^/]+)(\/(.*))?$/.exec(path)
    if (d && SLUG.test(d[1])) {
      if (d[2] === undefined) return send(res, 301, '', { location: `/d/${d[1]}/` })
      return serveDashboard(req, res, d[1], d[3] ?? '')
    }
    return notFound(req, res)
  }

  const admin = createAdmin({ chrome, listedFor, paletteIndex, auth, allMeta, readMeta, writeMeta, displayMeta, removeDashboard, siteSettings, saveSettings, send, readBody, now, byPlacement, publicUrl: google.publicUrl })

  return {
    handle: (req, res) =>
      handle(req, res).catch((e) => {
        if (!res.headersSent) json(res, e?.status ?? 500, { error: e?.status ? e.message : `Server error: ${e?.message ?? e}` })
        else res.end()
      })
  }
}
