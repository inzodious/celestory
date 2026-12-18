import { describe, expect, it, beforeAll, afterAll } from 'vitest'
import { generateKeyPairSync, createVerify } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { zipSync, strToU8 } from 'fflate'
import { createCelestoryServer } from './server.mjs'
import { sanitizeLive } from './core.mjs'
import { columnLetter, readGrid, serviceAccountFetch, sheetRange, writeCell } from './sheets.mjs'

const ID = '1AbCdEfGhIjKlMnOp_qr-st'
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
const SA = JSON.stringify({ type: 'service_account', client_email: 'dash@proj.iam.gserviceaccount.com', private_key: privateKey, token_uri: 'https://oauth2.googleapis.com/token' })
const CLIENT = 'client-123.apps.googleusercontent.com'
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')

/** A fake Google: OAuth sign-in codes, service account JWTs, and a Sheets API over one sheet. */
function fakeGoogle() {
  const g = {
    tokens: 0,
    email: 'owner@example.com',
    grid: [
      ['Address', 'Katie', 'Josh', 'Rent'],
      ['12 Oak St', false, true, 2495],
      ['9 Elm Ct', true, false, 2400],
      ['9 Elm Ct', false, false, 2300]
    ],
    writes: []
  }
  const ok = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
  g.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    if (url.href === 'https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(String(init.body))
      if (form.get('grant_type') === 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
        const [h, c, s] = form.get('assertion').split('.')
        const v = createVerify('RSA-SHA256')
        v.update(`${h}.${c}`)
        if (!v.verify(publicKey, Buffer.from(s, 'base64url'))) return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
        const claims = JSON.parse(Buffer.from(c, 'base64url').toString())
        expect(claims).toMatchObject({ iss: 'dash@proj.iam.gserviceaccount.com', scope: 'https://www.googleapis.com/auth/spreadsheets' })
        g.tokens++
        return ok({ access_token: 'sa-token', expires_in: 3600 })
      }
      const claims = { iss: 'https://accounts.google.com', aud: CLIENT, exp: Math.floor(Date.now() / 1000) + 3600, email: g.email, email_verified: true, name: 'Someone' }
      return ok({ id_token: `${b64u({ alg: 'RS256' })}.${b64u(claims)}.sig`, access_token: 'a' })
    }
    if (!url.href.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) throw new Error(`unexpected ${url}`)
    if (new Headers(init.headers).get('authorization') !== 'Bearer sa-token') return new Response('{}', { status: 401 })
    const path = decodeURIComponent(url.pathname)
    if (path === `/v4/spreadsheets/${ID}` && url.searchParams.get('includeGridData')) {
      expect(url.searchParams.get('ranges')).toBe("'All Listings'")
      const cell = (v) => ({ effectiveValue: typeof v === 'boolean' ? { boolValue: v } : typeof v === 'number' ? { numberValue: v } : { stringValue: v } })
      return ok({ sheets: [{ data: [{ rowData: g.grid.map((r) => ({ values: r.map(cell) })) }] }] })
    }
    if (path === `/v4/spreadsheets/${ID}`) return ok({ properties: { title: 'Shortlist' }, sheets: [{ properties: { sheetId: 7, title: 'All Listings' } }] })
    const m = /^\/v4\/spreadsheets\/[^/]+\/values\/'All Listings'!(.+)$/.exec(path)
    if (!m) throw new Error(`unexpected ${path}`)
    if (init.method === 'PUT') {
      expect(url.searchParams.get('valueInputOption')).toBe('RAW')
      const body = JSON.parse(init.body)
      const [, col, row] = /^([A-Z]+)(\d+)$/.exec(m[1])
      g.grid[Number(row) - 1][col.charCodeAt(0) - 65] = body.values[0][0]
      g.writes.push(`${m[1]}=${body.values[0][0]}`)
      return ok({ updatedCells: 1 })
    }
    if (m[1] === '1:1') return ok({ values: [g.grid[0]] })
    const k = /^([A-Z]+):\1$/.exec(m[1])
    if (k) return ok({ values: [g.grid.map((r) => r[k[1].charCodeAt(0) - 65])] })
    throw new Error(`unexpected range ${m[1]}`)
  }
  return g
}

const live = {
  tables: ['Listings'],
  sheets: [{ spreadsheetId: ID, ranges: ["'All Listings'"] }],
  writeBack: [{ spreadsheetId: ID, sheet: 'All Listings', keyColumn: 'Address', columns: ['Katie', 'Josh'] }],
  refreshSeconds: 10
}

function site(title, manifestLive = live) {
  return zipSync({ 'index.html': strToU8('<!doctype html><title>viewer</title>'), 'celestory-publish.json': strToU8(JSON.stringify({ format: 'celestory-publish', title, pages: [], live: manifestLive })) })
}

const cookiesOf = (r) => (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='))

describe('Google Sheets helpers', () => {
  it('names ranges and columns like Sheets', () => {
    expect(columnLetter(1)).toBe('A')
    expect(columnLetter(26)).toBe('Z')
    expect(columnLetter(27)).toBe('AA')
    expect(columnLetter(703)).toBe('AAA')
    expect(sheetRange("Joe's")).toBe("'Joe''s'")
  })

  it('keeps only well-formed live settings', () => {
    expect(sanitizeLive(live)).toEqual(live)
    expect(sanitizeLive({ tables: ['T'], sheets: [{ spreadsheetId: 'bad id!', ranges: ['x'] }] })).toBeUndefined()
    expect(sanitizeLive({ ...live, writeBack: [{ spreadsheetId: 'OtherSpreadsheet123', sheet: 'x', keyColumn: 'k', columns: ['c'] }], refreshSeconds: 1 })).toMatchObject({ writeBack: [], refreshSeconds: 5 })
    expect(sanitizeLive(null)).toBeUndefined()
  })

  it('signs in as a service account once and writes one cell by key', async () => {
    const g = fakeGoogle()
    const f = serviceAccountFetch(SA, { fetch: g.fetch })
    expect(f.email).toBe('dash@proj.iam.gserviceaccount.com')
    const grid = await readGrid(f, ID, "'All Listings'")
    expect(grid.sheets[0].data[0].rowData[1].values[0]).toEqual({ effectiveValue: { stringValue: '12 Oak St' } })
    expect(await writeCell(f, { spreadsheetId: ID, sheet: 'All Listings', keyColumn: 'Address', key: '12 Oak St', column: 'Katie', value: true })).toEqual({ cell: "'All Listings'!B2" })
    expect(g.grid[1][1]).toBe(true)
    expect(g.tokens).toBe(1)
    await expect(writeCell(f, { spreadsheetId: ID, sheet: 'All Listings', keyColumn: 'Address', key: '9 Elm Ct', column: 'Katie', value: true })).rejects.toThrow(/2 rows .* must be unique/)
    await expect(writeCell(f, { spreadsheetId: ID, sheet: 'All Listings', keyColumn: 'Address', key: 'Nowhere', column: 'Katie', value: true })).rejects.toThrow(/No row/)
    await expect(writeCell(f, { spreadsheetId: ID, sheet: 'All Listings', keyColumn: 'Address', key: '12 Oak St', column: 'Pets', value: true })).rejects.toThrow(/no column 'Pets'/)
    await expect(writeCell(f, { spreadsheetId: ID, sheet: 'All Listings', keyColumn: 'Address', key: '12 Oak St', column: 'Katie', value: '=HACK()' })).rejects.toThrow(/true or false/)
  })
})

describe('Celestory Server: live Google Sheets dashboards', () => {
  let server
  let base
  let g
  const TOKEN = 'publish-token-0123456789'
  beforeAll(async () => {
    g = fakeGoogle()
    server = createCelestoryServer({
      dataDir: mkdtempSync(join(tmpdir(), 'celestory-sheets-')),
      token: TOKEN,
      google: { clientId: CLIENT, clientSecret: 'shh', publicUrl: 'https://dash.example.com', allowed: ['owner@example.com', 'partner@example.com'] },
      googleServiceAccount: SA,
      fetch: g.fetch
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${server.address().port}`
    const put = (slug, access, extra = {}) => fetch(`${base}/api/dashboards/${slug}`, { method: 'PUT', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/zip', 'x-celestory-access': access, ...extra }, body: site(slug) })
    expect((await put('rentals', 'users')).status).toBe(201)
    expect((await put('open', 'password', { 'x-celestory-password': Buffer.from('pw').toString('base64') })).status).toBe(201)
  })
  afterAll(() => server.close())

  async function session(email) {
    g.email = email
    const start = await fetch(`${base}/auth/login?next=/`, { redirect: 'manual' })
    const state = new URL(start.headers.get('location')).searchParams.get('state')
    const r = await fetch(`${base}/auth/callback?code=c&state=${state}`, { redirect: 'manual', headers: { cookie: cookiesOf(start).join('; ') } })
    return cookiesOf(r).find((c) => c.startsWith('celestory_session='))
  }

  const RANGE = `range=${encodeURIComponent("'All Listings'")}`
  const write = (slug, body, headers = {}) =>
    fetch(`${base}/d/${slug}/api/sheets/${ID}/write`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...headers }, body: JSON.stringify(body) })
  const tick = { sheet: 'All Listings', keyColumn: 'Address', key: '12 Oak St', column: 'Josh', value: false }

  it('says it can read Google Sheets', async () => {
    expect(await (await fetch(`${base}/api/health`)).json()).toMatchObject({ sheets: true, version: '1.3.0' })
  })

  it('reads only declared ranges, behind the dashboard sign-in', async () => {
    expect((await fetch(`${base}/d/rentals/api/sheets/${ID}?${RANGE}`)).status).toBe(401)
    const s = await session('owner@example.com')
    const r = await fetch(`${base}/d/rentals/api/sheets/${ID}?${RANGE}`, { headers: { cookie: s } })
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect((await r.json()).sheets[0].data[0].rowData).toHaveLength(4)
    expect((await fetch(`${base}/d/rentals/api/sheets/${ID}`, { headers: { cookie: s } })).status).toBe(200)
    expect((await fetch(`${base}/d/rentals/api/sheets/${ID}?range=Secrets!A1`, { headers: { cookie: s } })).status).toBe(403)
    expect((await fetch(`${base}/d/rentals/api/sheets/OtherSpreadsheet123?${RANGE}`, { headers: { cookie: s } })).status).toBe(404)
  })

  it('writes a declared checkbox for an approved, signed-in account', async () => {
    const s = await session('partner@example.com')
    const r = await write('rentals', tick, { cookie: s })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ cell: "'All Listings'!C2", by: 'partner@example.com' })
    expect(g.grid[1][2]).toBe(false)
  })

  it('refuses writes that are cross-site, undeclared, not boolean or anonymous', async () => {
    const s = await session('owner@example.com')
    expect((await write('rentals', tick, { cookie: s, origin: 'https://evil.example' })).status).toBe(403)
    expect((await write('rentals', { ...tick, column: 'Rent' }, { cookie: s })).status).toBe(403)
    expect((await write('rentals', { ...tick, keyColumn: 'Rent' }, { cookie: s })).status).toBe(403)
    expect((await write('rentals', { ...tick, value: '=IMPORTRANGE()' }, { cookie: s })).status).toBe(400)
    expect((await write('rentals', tick, { cookie: s, 'content-type': 'text/plain' })).status).toBe(415)
    expect((await write('rentals', tick)).status).toBe(401)
    const before = g.writes.length
    expect((await write('open', tick, { cookie: await passwordCookie() })).status).toBe(401)
    expect(g.writes.length).toBe(before)
  })

  async function passwordCookie() {
    const r = await fetch(`${base}/d/open/login`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=pw' })
    return cookiesOf(r).find((c) => c.startsWith('celestory_open='))
  }

  it('lets a password visitor read a live dashboard but not change it', async () => {
    const c = await passwordCookie()
    expect((await fetch(`${base}/d/open/api/sheets/${ID}?${RANGE}`, { headers: { cookie: c } })).status).toBe(200)
  })

  it('reports a missing service account', async () => {
    const plain = createCelestoryServer({ dataDir: mkdtempSync(join(tmpdir(), 'celestory-sheets-')), token: TOKEN })
    await new Promise((r) => plain.listen(0, '127.0.0.1', r))
    const at = `http://127.0.0.1:${plain.address().port}`
    await fetch(`${at}/api/dashboards/pub`, { method: 'PUT', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/zip', 'x-celestory-access': 'public' }, body: site('pub') })
    const r = await fetch(`${at}/d/pub/api/sheets/${ID}?${RANGE}`)
    expect(r.status).toBe(503)
    expect((await r.json()).error).toMatch(/service account/)
    plain.close()
  })
})
