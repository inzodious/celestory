/**
 * "Sign in with Google" for a Celestory Server destination: Celestory listens once on a loopback port, opens the server's
 * /connect page in the browser, and the server (after Google sign-in and a confirmation) sends the browser back to
 * that port with a publishing key. The key never passes through anything but this computer and the server.
 */
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import type { AddressInfo } from 'node:net'
import { PublishError } from './targets/common'
import { celestoryServerBase } from './targets/celestoryServer'

export interface CelestoryConnectResult {
  key: string
  email: string
}

const DONE_PAGE = (ok: boolean, text: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>Celestory</title></head><body style="font:15px system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;background:#f3f2f1;color:#252423"><div style="text-align:center"><div style="font-size:20px;font-weight:600;margin-bottom:8px">${ok ? 'Celestory is connected' : 'Celestory was not connected'}</div><div>${text}</div></div></body></html>`

export async function connectCelestoryServer(rawUrl: string, openExternal: (url: string) => Promise<void> | void, opts: { fetch?: typeof fetch; timeoutMs?: number; computerName?: string } = {}): Promise<CelestoryConnectResult> {
  const base = celestoryServerBase(rawUrl)
  const doFetch = opts.fetch ?? fetch
  let health: { name?: string; product?: string; signIn?: string } = {}
  try {
    health = (await (await doFetch(`${base}/api/health`)).json()) as typeof health
  } catch {
    throw new PublishError(`Celestory could not reach ${base}. Check the address.`)
  }
  const celestory = health.name === 'celestory-server' || health.product === 'celestory-server'
  if (!celestory && health.name === 'lumen-server') throw new PublishError(`${base} runs Lumen Server, from before the rename to Celestory. Update it to Celestory Server (server/README.md in the Celestory repository) and try again.`)
  if (!celestory) throw new PublishError(`${base} answers, but it is not a Celestory Server.`)
  if (health.signIn !== 'google') throw new PublishError('This server does not have Google sign-in set up. Paste its server token instead.')

  const state = randomBytes(16).toString('base64url')
  return new Promise<CelestoryConnectResult>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (u.pathname !== '/celestory-callback') {
        res.writeHead(404).end()
        return
      }
      const key = u.searchParams.get('key') ?? ''
      const email = u.searchParams.get('email') ?? ''
      if (u.searchParams.get('state') !== state || !key.startsWith('lsk_')) {
        res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' }).end(DONE_PAGE(false, 'Start the sign-in again from Celestory.'))
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(DONE_PAGE(true, `Signed in as ${email.replace(/[<>&"]/g, '')}. You can close this tab and go back to Celestory.`))
      finish(() => resolve({ key, email }))
    })
    const finish = (fn: () => void) => {
      clearTimeout(timer)
      server.close()
      fn()
    }
    server.on('error', (e) => finish(() => reject(e)))
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port
      const q = new URLSearchParams({ callback: `http://127.0.0.1:${port}/celestory-callback`, state, name: (opts.computerName ?? hostname()).slice(0, 80) })
      timer = setTimeout(() => finish(() => reject(new PublishError('The sign-in was not finished within 5 minutes.'))), opts.timeoutMs ?? 5 * 60 * 1000)
      Promise.resolve(openExternal(`${base}/connect?${q}`)).catch((e) => finish(() => reject(e)))
    })
  })
}
