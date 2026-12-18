#!/usr/bin/env node
/** Celestory Server entry point: configuration from the environment (see README.md). */
import { chownSync, lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCelestoryServer, VERSION } from './server.mjs'
import { parseAllowed } from './auth.mjs'

const env = process.env
// settings named LUMEN_SERVER_* before the rename to Celestory still work
for (const [k, v] of Object.entries(env)) if (k.startsWith('LUMEN_') && env[`CELESTORY_${k.slice(6)}`] === undefined) env[`CELESTORY_${k.slice(6)}`] = v
const port = Number(env.PORT || 8080)
const dataDir = env.CELESTORY_SERVER_DATA || '/data'

/** Started as root (the Docker image): hand the data folder to the unprivileged user, then become that user. */
function dropPrivileges() {
  if (typeof process.getuid !== 'function' || process.getuid() !== 0) return
  const uid = Number(env.CELESTORY_SERVER_UID || 1000)
  const gid = Number(env.CELESTORY_SERVER_GID || uid)
  if (uid === 0) return
  mkdirSync(dataDir, { recursive: true })
  const walk = (p) => {
    const st = lstatSync(p)
    if (st.uid !== uid || st.gid !== gid) chownSync(p, uid, gid)
    if (st.isDirectory()) for (const n of readdirSync(p)) walk(join(p, n))
  }
  walk(dataDir)
  process.setgroups?.([])
  process.setgid(gid)
  process.setuid(uid)
}

try {
  dropPrivileges()
  const server = createCelestoryServer({
    dataDir,
    token: env.CELESTORY_SERVER_TOKEN,
    title: env.CELESTORY_SERVER_TITLE,
    listing: (env.CELESTORY_SERVER_LISTING || 'on').toLowerCase() !== 'off',
    maxBytes: Number(env.CELESTORY_SERVER_MAX_MB || 200) * 1024 * 1024,
    secureCookies: (env.CELESTORY_SERVER_SECURE_COOKIES || '').toLowerCase() === 'true',
    google: {
      clientId: env.CELESTORY_SERVER_GOOGLE_CLIENT_ID,
      clientSecret: env.CELESTORY_SERVER_GOOGLE_CLIENT_SECRET,
      publicUrl: env.CELESTORY_SERVER_PUBLIC_URL,
      allowed: parseAllowed(env.CELESTORY_SERVER_ALLOWED_EMAILS)
    },
    googleServiceAccount: env.CELESTORY_SERVER_GOOGLE_SERVICE_ACCOUNT || (env.CELESTORY_SERVER_GOOGLE_SERVICE_ACCOUNT_FILE ? readFileSync(env.CELESTORY_SERVER_GOOGLE_SERVICE_ACCOUNT_FILE, 'utf8') : undefined),
    trustProxy: { true: true, on: true, false: false, off: false }[(env.CELESTORY_SERVER_TRUST_PROXY || '').toLowerCase()] ?? 'auto'
  })
  server.listen(port, () => console.log(`Celestory Server ${VERSION} listening on port ${port}`))
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)))
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e))
  process.exit(1)
}
