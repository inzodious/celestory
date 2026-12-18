/**
 * Google Sheets over its REST API (sheets.googleapis.com/v4), shared by Celestory Server (Node and Workers) and the
 * Celestory desktop app's connector (src/main/ipc/connectors/gsheets.ts). No dependencies: `fetch` and WebCrypto only.
 *
 * Reads return the Sheets API's own JSON (the M engine's GoogleSheets.Contents converts it, src/core/m/lib/gsheets.ts).
 * A write sets one cell: the row whose key column holds the key, in a column named by its header (first row).
 */

export const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets'
export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets'
const META_FIELDS = 'properties/title,sheets/properties(sheetId,title,hidden,sheetType),namedRanges(namedRangeId,name)'
const GRID_FIELDS = 'sheets/data/rowData/values(effectiveValue,effectiveFormat/numberFormat/type)'
const ID = /^[A-Za-z0-9_-]{10,200}$/

export class SheetsError extends Error {
  constructor(message, status = 502) {
    super(message)
    this.status = status
  }
}

export function validSpreadsheetId(id) {
  return typeof id === 'string' && ID.test(id)
}

/** A sheet title as an A1 range: 'All Listings' */
export function sheetRange(title) {
  return `'${String(title).replace(/'/g, "''")}'`
}

/** 1 → A, 27 → AA */
export function columnLetter(n) {
  let s = ''
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s
  return s
}

async function call(authFetch, url, init) {
  const res = await authFetch(url, init)
  if (res.ok) return res.json()
  let message = `HTTP ${res.status}`
  try {
    const body = await res.json()
    if (body?.error?.message) message = body.error.message
  } catch {
    /* not JSON */
  }
  if (res.status === 403 || res.status === 404) message += '. Share the spreadsheet with the account Celestory reads it as (for a service account, its client_email).'
  throw new SheetsError(`Google Sheets: ${message}`, res.status === 404 ? 404 : res.status === 403 ? 403 : 502)
}

/** The spreadsheet's sheets and named ranges. */
export function readMeta(authFetch, spreadsheetId) {
  if (!validSpreadsheetId(spreadsheetId)) throw new SheetsError('Not a Google Sheets spreadsheet id.', 400)
  return call(authFetch, `${SHEETS_API}/${spreadsheetId}?fields=${encodeURIComponent(META_FIELDS)}`)
}

/** The grid of a range (a sheet title or a named range), cells with their effective value and number format type. */
export function readGrid(authFetch, spreadsheetId, range) {
  if (!validSpreadsheetId(spreadsheetId)) throw new SheetsError('Not a Google Sheets spreadsheet id.', 400)
  return call(authFetch, `${SHEETS_API}/${spreadsheetId}?ranges=${encodeURIComponent(range)}&includeGridData=true&fields=${encodeURIComponent(GRID_FIELDS)}`)
}

const same = (cell, key) => cell !== undefined && cell !== null && cell !== '' && (cell === key || String(cell).trim() === String(key).trim())

/**
 * Sets one cell: { spreadsheetId, sheet, keyColumn, key, column, value } (headers in the sheet's first row). The value is
 * written as is (valueInputOption RAW), so text can never become a formula, and a boolean keeps a checkbox ticked or not.
 * Returns { cell: "'Sheet'!B4" }.
 */
export async function writeCell(authFetch, req) {
  const { spreadsheetId, sheet, keyColumn, key, column, value } = req ?? {}
  if (!validSpreadsheetId(spreadsheetId)) throw new SheetsError('Not a Google Sheets spreadsheet id.', 400)
  if (typeof sheet !== 'string' || !sheet || typeof keyColumn !== 'string' || typeof column !== 'string') throw new SheetsError('Name the sheet, the key column and the column to write.', 400)
  if (typeof value !== 'boolean') throw new SheetsError('Only true or false can be written back.', 400)
  if (key === null || key === undefined || key === '') throw new SheetsError('The row has no key.', 400)
  const range = sheetRange(sheet)
  const base = `${SHEETS_API}/${spreadsheetId}/values`
  const head = await call(authFetch, `${base}/${encodeURIComponent(`${range}!1:1`)}?valueRenderOption=UNFORMATTED_VALUE`)
  const headers = (head.values?.[0] ?? []).map((h) => String(h ?? '').trim())
  const k = headers.indexOf(keyColumn.trim())
  const c = headers.indexOf(column.trim())
  if (k < 0) throw new SheetsError(`The sheet '${sheet}' has no column '${keyColumn}' in its first row.`, 404)
  if (c < 0) throw new SheetsError(`The sheet '${sheet}' has no column '${column}' in its first row.`, 404)
  const keyLetter = columnLetter(k + 1)
  const keys = await call(authFetch, `${base}/${encodeURIComponent(`${range}!${keyLetter}:${keyLetter}`)}?valueRenderOption=UNFORMATTED_VALUE&majorDimension=COLUMNS`)
  const col = keys.values?.[0] ?? []
  const rows = []
  for (let i = 1; i < col.length; i++) if (same(col[i], key)) rows.push(i + 1)
  if (!rows.length) throw new SheetsError(`No row of '${sheet}' has ${keyColumn} = ${String(key)}.`, 404)
  if (rows.length > 1) throw new SheetsError(`${rows.length} rows of '${sheet}' have ${keyColumn} = ${String(key)}; the key column must be unique.`, 409)
  const cell = `${range}!${columnLetter(c + 1)}${rows[0]}`
  await call(authFetch, `${base}/${encodeURIComponent(cell)}?valueInputOption=RAW`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ range: cell, majorDimension: 'ROWS', values: [[value]] })
  })
  return { cell }
}

const b64url = (bytes) => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function pemToBytes(pem) {
  const body = String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  const bin = atob(body)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Parses a service account JSON key (as downloaded from the Google Cloud console). */
export function parseServiceAccount(json) {
  let key
  try {
    key = typeof json === 'string' ? JSON.parse(json) : json
  } catch {
    throw new SheetsError('The Google service account key is not valid JSON.', 500)
  }
  if (!key?.client_email || !key?.private_key) throw new SheetsError('The Google service account key has no client_email or private_key.', 500)
  return { email: String(key.client_email), privateKey: String(key.private_key), tokenUri: String(key.token_uri || 'https://oauth2.googleapis.com/token') }
}

/**
 * Access tokens for a service account (JWT bearer grant, RS256 with WebCrypto), cached until a minute before they
 * expire. Returns `authFetch(url, init)`, a fetch that sends the token.
 */
export function serviceAccountFetch(serviceAccountJson, { scope = SHEETS_SCOPE, fetch: fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const sa = parseServiceAccount(serviceAccountJson)
  let cached = null
  let keyPromise = null
  async function token() {
    if (cached && cached.expiresAt > now() + 60_000) return cached.token
    keyPromise ??= crypto.subtle.importKey('pkcs8', pemToBytes(sa.privateKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
    const iat = Math.floor(now() / 1000)
    const enc = new TextEncoder()
    const head = b64url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })))
    const claims = b64url(enc.encode(JSON.stringify({ iss: sa.email, scope, aud: sa.tokenUri, iat, exp: iat + 3600 })))
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await keyPromise, enc.encode(`${head}.${claims}`)))
    const res = await fetchImpl(sa.tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${b64url(sig)}` })
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok || !body.access_token) throw new SheetsError(`Google sign-in for ${sa.email} failed: ${body.error_description || body.error || `HTTP ${res.status}`}`, 502)
    cached = { token: body.access_token, expiresAt: now() + (Number(body.expires_in) || 3600) * 1000 }
    return cached.token
  }
  const authFetch = async (url, init = {}) => fetchImpl(url, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${await token()}` } })
  authFetch.email = sa.email
  return authFetch
}
