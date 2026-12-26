/**
 * Live Google Sheets data in a published dashboard (manifest `live`, core/publish/bundle.ts).
 *
 * While the dashboard is open and visible, the viewer reads the declared sheet ranges from its Celestory Server
 * (`api/sheets/<id>?range=…` next to the manifest) every `refreshSeconds`, and again when the tab comes back and right
 * after a checkbox is written. When a sheet changed, the live tables' own queries run again in the browser (the same M
 * engine as Celestory Desktop, fed the answers already read) and the report redraws; an unchanged sheet costs one read
 * and no redraw. Checkbox write-back posts to `api/sheets/<id>/write` as the signed-in account.
 */
import { create } from 'zustand'
import type { PublishLive } from '@core/publish/bundle'
import { refreshProject, type RefreshHost } from '@core/data/refresh'
import { DataCache, requestKey } from '@core/m/driver.ts'
import type { DataRequest } from '@core/m/host.ts'
import type { ConnectorRequest, SheetsWriteRequest, SheetsWriteResult } from '@shared/host'
import { identitiesToFilter } from '@core/report/sq'
import { useApp } from '../state/store'
import { useInteraction } from '../state/interaction'
import { setLiveRefresher } from '../report/writeBack'
import { setBrowserConnectors } from './browserHost'

export interface LiveStatus {
  state: 'off' | 'connecting' | 'live' | 'error'
  /** last time the sheets were read successfully */
  checkedAt?: number
  /** last time the data changed */
  changedAt?: number
  error?: string
}

export const useLiveStatus = create<LiveStatus>(() => ({ state: 'off' }))

async function readJson(res: Response): Promise<unknown> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null
  if (!res.ok) {
    const why = body?.error ?? `HTTP ${res.status}`
    throw new Error(res.status === 401 ? `${why} Your sign-in may have expired: reload the page.` : why)
  }
  return body
}

/**
 * Drops the selected data points that the new data no longer holds (a listing removed from the sheet while it was
 * selected): a selection that matches no row would filter every other visual of its page to nothing.
 */
export function dropStaleSelections(): void {
  const engine = useApp.getState().engine
  if (!engine) return
  const it = useInteraction.getState()
  for (const [page, sel] of Object.entries(it.crossFilter)) {
    if (!sel?.identities.length) continue
    const kept = sel.identities.filter((id) => {
      const first = id.fields[0]
      const filter = identitiesToFilter([id])
      if (!first || !filter) return true
      try {
        return engine.distinctValues({ column: { kind: 'sq', expr: first.expr }, filters: [filter], limit: 1 }).values.length > 0
      } catch {
        return true
      }
    })
    if (kept.length !== sel.identities.length) it.setCrossFilter(page, { ...sel, identities: kept })
  }
}

/** Reads and writes the dashboard's sheets through its server. `base` is the dashboard folder (ends with /). */
export function sheetsApi(base: string, fetchImpl: typeof fetch = fetch) {
  const url = (id: string, range?: string, write = false) => {
    const u = new URL(`api/sheets/${encodeURIComponent(id)}${write ? '/write' : ''}`, base)
    if (range !== undefined) u.searchParams.set('range', range)
    return u.href
  }
  return {
    async request(req: ConnectorRequest): Promise<unknown> {
      if (req.kind === 'gsheets-meta') return readJson(await fetchImpl(url(req.spreadsheetId), { cache: 'no-store', credentials: 'same-origin' }))
      if (req.kind === 'gsheets-values') return readJson(await fetchImpl(url(req.spreadsheetId, req.range), { cache: 'no-store', credentials: 'same-origin' }))
      throw new Error('A published dashboard reads Google Sheets only.')
    },
    async write(req: SheetsWriteRequest): Promise<SheetsWriteResult> {
      const { spreadsheetId, ...body } = req
      return (await readJson(
        await fetchImpl(url(spreadsheetId, undefined, true), { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      )) as SheetsWriteResult
    }
  }
}

export interface LiveOptions {
  /** the dashboard folder URL (ends with /) */
  base: string
  fetch?: typeof fetch
  /** called after the data changed and the report was told (tests) */
  onChange?(): void
  /** visibility of the page (tests) */
  visible?(): boolean
}

/**
 * Starts live refresh for the loaded dashboard. Returns `{ refresh(force), stop() }`; `refresh(true)` reloads even an
 * unchanged sheet (after Reset, which reopens the published snapshot).
 */
export function startLive(live: PublishLive, opts: LiveOptions) {
  const api = sheetsApi(opts.base, opts.fetch)
  setBrowserConnectors({ request: api.request, sheetsWrite: api.write })
  const host: RefreshHost = {
    fs: new Proxy({} as RefreshHost['fs'], {
      get: () => async () => {
        throw new Error('A published dashboard has no files.')
      }
    }),
    connectors: {
      request: api.request,
      sqlQuery: async () => {
        throw new Error('A published dashboard reads Google Sheets only.')
      },
      sqlListItems: async () => {
        throw new Error('A published dashboard reads Google Sheets only.')
      },
      http: async () => {
        throw new Error('A published dashboard reads Google Sheets only.')
      }
    },
    now: () => new Date()
  }
  const requests: DataRequest[] = live.sheets.flatMap((s) => s.ranges.map((range): DataRequest => ({ kind: 'gsheets-values', spreadsheetId: s.spreadsheetId, range })))
  let last = ''
  let running: Promise<void> | null = null
  let stopped = false
  useLiveStatus.setState({ state: 'connecting', error: undefined })

  async function once(force: boolean): Promise<void> {
    const cache = new DataCache()
    const parts: string[] = []
    for (const req of requests) {
      const value = await api.request(req as ConnectorRequest)
      parts.push(JSON.stringify(value))
      cache.set(requestKey(req), { ok: true, value })
    }
    const sig = parts.join('\u0000')
    const checkedAt = Date.now()
    if (!force && sig === last) {
      useLiveStatus.setState({ state: 'live', checkedAt, error: undefined })
      return
    }
    const project = useApp.getState().project
    if (!project || stopped) return
    const r = await refreshProject(project, host, { tables: live.tables, cache })
    const failed = r.tables.filter((t) => !t.ok)
    if (failed.length === r.tables.length && failed.length) throw new Error(failed[0]!.error ?? 'The live tables could not be refreshed.')
    last = sig
    useApp.getState().dataChanged()
    dropStaleSelections()
    useLiveStatus.setState({ state: failed.length ? 'error' : 'live', checkedAt, changedAt: checkedAt, error: failed.length ? failed.map((t) => `${t.table}: ${t.error}`).join(' ') : undefined })
    opts.onChange?.()
  }

  let queued: { force: boolean; done: Promise<void> } | null = null

  function run(force: boolean): Promise<void> {
    running = once(force)
      .catch((e: unknown) => useLiveStatus.setState({ state: 'error', error: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        running = null
      })
    return running
  }

  /** One read at a time; calls while one runs share the next run (forced if any of them asked). */
  function refresh(force = false): Promise<void> {
    if (stopped) return Promise.resolve()
    if (!running) return run(force)
    if (queued) {
      queued.force ||= force
      return queued.done
    }
    const q: { force: boolean; done: Promise<void> } = { force, done: Promise.resolve() }
    q.done = running.then(() => {
      queued = null
      return stopped ? undefined : run(q.force)
    })
    queued = q
    return q.done
  }

  const visible = opts.visible ?? (() => typeof document === 'undefined' || document.visibilityState === 'visible')
  const timer = setInterval(() => visible() && void refresh(false), Math.max(5, live.refreshSeconds) * 1000)
  const onVisible = () => visible() && void refresh(false)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
  setLiveRefresher((force) => refresh(force))
  void refresh(true)

  return {
    refresh,
    stop() {
      stopped = true
      clearInterval(timer)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
      setLiveRefresher(null)
      useLiveStatus.setState({ state: 'off' })
    }
  }
}
