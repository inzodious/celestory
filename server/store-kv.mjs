/**
 * Cloudflare Workers KV storage for Celestory Server (worker.mjs), with the contract described in store-fs.mjs.
 *
 * Keys: `state` { settings, keys }; `index` { dashboards: { slug: meta }, blobs: { sha256: bytes } }; `blob:<sha256>`
 * one site file. Site files are content-addressed: a meta's `files` maps each path to its hash, so the viewer files
 * every dashboard shares are stored once and a republish uploads only what changed. Blobs no dashboard uses any more
 * are deleted when a dashboard is replaced or removed. KV is eventually consistent across locations (up to a minute),
 * which suits a site with one publisher.
 */
import { Buffer } from 'node:buffer'

const BLOB = (h) => `blob:${h}`

export async function createKvStore(kv, opts = {}) {
  const [st, ix] = await Promise.all([kv.get('state', 'json'), kv.get('index', 'json')])
  const state = { settings: st?.settings ?? {}, keys: Array.isArray(st?.keys) ? st.keys : [] }
  const index = { dashboards: ix?.dashboards ?? {}, blobs: ix?.blobs ?? {} }
  const saveState = () => kv.put('state', JSON.stringify(state))
  const saveIndex = () => kv.put('index', JSON.stringify(index))

  async function collect() {
    const used = new Set()
    for (const m of Object.values(index.dashboards)) for (const h of Object.values(m.files ?? {})) used.add(h)
    const unused = Object.keys(index.blobs).filter((h) => !used.has(h))
    for (const h of unused) delete index.blobs[h]
    await saveIndex()
    await Promise.all(unused.map((h) => kv.delete(BLOB(h))))
  }

  return {
    state: () => ({ secret: opts.secret, settings: state.settings, keys: state.keys }),
    readMeta: async (slug) => index.dashboards[slug] ?? null,
    allMeta: async () => Object.values(index.dashboards),
    async writeMeta(slug, meta) {
      index.dashboards[slug] = meta
      await saveIndex()
    },
    async removeDashboard(slug) {
      delete index.dashboards[slug]
      await collect()
    },
    async saveSettings(s) {
      state.settings = s
      await saveState()
    },
    async saveKeys(k) {
      state.keys = k
      await saveState()
    },
    async putSite(slug, files, meta) {
      let bytes = 0
      for (const h of new Set(files.values())) {
        if (!(h in index.blobs)) {
          const { metadata } = await kv.getWithMetadata(BLOB(h), 'stream').then((r) => (r.value?.cancel(), r))
          index.blobs[h] = Number(metadata?.size ?? 0)
        }
      }
      for (const h of files.values()) bytes += index.blobs[h] ?? 0
      meta.bytes = bytes
      meta.files = Object.fromEntries(files)
      index.dashboards[slug] = meta
      await collect()
    },
    async readSiteFile(meta, rel) {
      const h = meta.files?.[rel]
      if (!h) return null
      const data = await kv.get(BLOB(h), { type: 'arrayBuffer', cacheTtl: 86400 })
      return data ? Buffer.from(data) : null
    },
    blobs: {
      maxBytes: 25 * 1024 * 1024,
      async missing(hashes) {
        const unknown = hashes.filter((h) => !(h in index.blobs))
        const found = await Promise.all(unknown.map((h) => kv.getWithMetadata(BLOB(h), 'stream').then((r) => (r.value?.cancel(), r.value !== null))))
        return unknown.filter((_, i) => !found[i])
      },
      put: (h, data) => kv.put(BLOB(h), data, { metadata: { size: data.length } }),
      async get(h) {
        const data = await kv.get(BLOB(h), 'arrayBuffer')
        return data ? Buffer.from(data) : null
      }
    }
  }
}
