/**
 * Celestory Server on Node (Docker, a NAS): the handler from core.mjs over folder storage (store-fs.mjs), as an http server.
 * worker.mjs is the same handler on Cloudflare Workers with KV storage.
 */
import { createServer } from 'node:http'
import { createHandler } from './core.mjs'
import { createFsStore } from './store-fs.mjs'

export { VERSION, esc, safeEqual, hashPassword, parseCookies, page, isPrivateAddress, clientAddress, createHandler } from './core.mjs'

export function createCelestoryServer(opts) {
  const store = createFsStore(opts.dataDir)
  const { handle } = createHandler({ ...opts, store, state: store.state() })
  return createServer((req, res) => void handle(req, res))
}
