#!/usr/bin/env node
/**
 * Moves a Celestory Server data folder (store-fs.mjs) to Workers KV (store-kv.mjs): writes the entries as a JSON file for
 * `npx wrangler kv bulk put <file> --binding CELESTORY_KV --remote`. Its secret.key is printed to set as the Worker's
 * CELESTORY_SERVER_SECRET, so signed-in browsers and connected Celestory computers keep working.
 *
 *   node server/kv-export.mjs <data folder> <out.json>
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]))
const readJson = (f, fallback) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : fallback)

export function exportToKv(dataDir) {
  const root = join(dataDir, 'dashboards')
  const blobs = new Map()
  const dashboards = {}
  for (const slug of existsSync(root) ? readdirSync(root) : []) {
    if (slug.startsWith('.')) continue
    const meta = readJson(join(root, slug, 'meta.json'), null)
    const site = join(root, slug, 'site')
    if (!meta || !existsSync(site)) continue
    const files = {}
    for (const f of walk(site)) {
      const data = readFileSync(f)
      const h = createHash('sha256').update(data).digest('hex')
      blobs.set(h, data)
      files[relative(site, f).split(sep).join('/')] = h
    }
    dashboards[slug] = { ...meta, files }
  }
  const sizes = Object.fromEntries([...blobs].map(([h, d]) => [h, d.length]))
  return [
    { key: 'state', value: JSON.stringify({ settings: readJson(join(dataDir, 'settings.json'), {}), keys: readJson(join(dataDir, 'keys.json'), []) }) },
    { key: 'index', value: JSON.stringify({ dashboards, blobs: sizes }) },
    ...[...blobs].map(([h, d]) => ({ key: `blob:${h}`, value: d.toString('base64'), base64: true, metadata: { size: d.length } }))
  ]
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [dataDir, out] = process.argv.slice(2)
  if (!dataDir || !out) {
    console.error('Usage: node kv-export.mjs <data folder> <out.json>')
    process.exit(1)
  }
  const entries = exportToKv(dataDir)
  writeFileSync(out, JSON.stringify(entries))
  console.log(`${entries.length} entries written to ${out} (${entries.length - 2} files).`)
  const secret = join(dataDir, 'secret.key')
  if (existsSync(secret)) console.log(`Set CELESTORY_SERVER_SECRET to the contents of ${secret} (npx wrangler secret put CELESTORY_SERVER_SECRET).`)
}
