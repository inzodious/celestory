/**
 * Checkbox write-back to Google Sheets (core/report/writeBack.ts holds the settings and their resolution).
 *
 * A tick shows at once (pending), goes to the sheet through `window.wbi.connectors.sheetsWrite` (desktop: the
 * stored Google credential; a published dashboard: its Celestory Server as the signed-in account), then the table
 * is refreshed from the sheet: by the published dashboard's live refresher when there is one, else with a refresh
 * of that table. A failed write puts the box back and says why.
 */
import { create } from 'zustand'
import type { Scalar } from '@core/model/data'
import { refreshProject } from '@core/data/refresh'
import { resolveWrite } from '@core/report/writeBack'
import { useApp } from '../state/store'
import { toast } from '../app/ui/Notify'
import { refreshHost } from '../views/powerquery/credentials'
import { findPage, findVisual } from './pbir'

/** visual|queryRef|key → the value being written */
export const usePendingWrites = create<{ pending: Record<string, boolean> }>(() => ({ pending: {} }))

export const pendingKey = (visualName: string, queryRef: string, key: Scalar): string => `${visualName}|${queryRef}|${key instanceof Date ? key.toISOString() : String(key)}`

/** A published dashboard's live refresher (viewer/live.ts): refreshes the live tables now. */
let liveRefresh: ((force: boolean) => Promise<void>) | null = null

export function setLiveRefresher(f: ((force: boolean) => Promise<void>) | null): void {
  liveRefresh = f
}

function setPending(k: string, v: boolean | undefined): void {
  usePendingWrites.setState((s) => {
    const pending = { ...s.pending }
    if (v === undefined) delete pending[k]
    else pending[k] = v
    return { pending }
  })
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')

async function refreshTable(table: string): Promise<void> {
  if (liveRefresh) return liveRefresh(true)
  const project = useApp.getState().project
  if (!project) return
  const r = await refreshProject(project, refreshHost(), { tables: [table] })
  useApp.getState().dataChanged()
  const failed = r.tables.find((t) => !t.ok)
  if (failed) throw new Error(failed.error ?? 'The table could not be refreshed.')
}

/** Writes one checkbox of a table visual to its sheet. */
export async function writeCheckbox(pageName: string, visualName: string, queryRef: string, key: Scalar, value: boolean): Promise<void> {
  const { project } = useApp.getState()
  const visual = findVisual(findPage(project?.report, pageName), visualName)
  if (!project || !visual) return
  const target = resolveWrite(project.model, visual.json, queryRef)
  if (typeof target === 'string') {
    toast({ kind: 'warning', title: 'Not written back', message: target })
    return
  }
  if (key === null || key === '') {
    toast({ kind: 'warning', title: 'Not written back', message: 'This row has no value in the row key column.' })
    return
  }
  const write = window.wbi.connectors.sheetsWrite
  if (!write) {
    toast({ kind: 'warning', title: 'Not written back', message: 'Writing to Google Sheets needs the Celestory desktop app or a Celestory Server.' })
    return
  }
  const k = pendingKey(visualName, queryRef, key)
  setPending(k, value)
  try {
    await write({ spreadsheetId: target.spreadsheetId, sheet: target.sheet, keyColumn: target.keyColumn, key: key instanceof Date ? key.toISOString() : key instanceof Uint8Array ? '' : key, column: target.column, value })
  } catch (e) {
    setPending(k, undefined)
    toast({ kind: 'error', title: 'Not written back', message: message(e) })
    return
  }
  try {
    await refreshTable(target.table)
  } catch (e) {
    toast({ kind: 'warning', title: 'Saved to the sheet', message: `The table could not be refreshed: ${message(e)}` })
  } finally {
    setPending(k, undefined)
  }
}
