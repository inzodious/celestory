import { afterEach, describe, expect, it } from 'vitest'
import { buildPublishBundle } from '@core/publish/bundle'
import { rentalProject, SHEET_ID } from '@core/publish/__tests__/liveFixture'
import { columnExpr } from '@core/report/sq'
import { useApp } from '../state/store'
import { useInteraction } from '../state/interaction'
import { sheetsApi, startLive, useLiveStatus } from './live'

const cell = (v: unknown) => ({ effectiveValue: typeof v === 'boolean' ? { boolValue: v } : typeof v === 'number' ? { numberValue: v } : { stringValue: v } })

function fakeServer(rows: unknown[][]) {
  const calls: Array<{ url: string; method: string; body?: unknown }> = []
  const fetchImpl = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined })
    if (init.method === 'POST') return new Response(JSON.stringify({ cell: "'All Listings'!B2", by: 'owner@example.com' }))
    const grid = { sheets: [{ data: [{ rowData: [['Address', 'Katie', 'Josh', 'Rent'], ...rows].map((r) => ({ values: r.map(cell) })) }] }] }
    return new Response(JSON.stringify(grid))
  }) as typeof fetch
  return { calls, fetchImpl }
}

let stop: (() => void) | undefined
afterEach(() => {
  stop?.()
  stop = undefined
})

describe('live Google Sheets in a published dashboard', () => {
  it('reloads the live tables when the sheet changes, and only then', async () => {
    const project = rentalProject()
    const live = buildPublishBundle(project).manifest.live!
    useApp.getState().setProject(project)
    const rows: unknown[][] = [['12 Oak St', false, true, 2495]]
    const srv = fakeServer(rows)
    let changes = 0
    const l = startLive(live, { base: 'https://dash.test/d/rentals/', fetch: srv.fetchImpl, visible: () => false, onChange: () => changes++ })
    stop = l.stop
    await l.refresh(true)
    const data = () => useApp.getState().project!.data.tables.get('Listings')!
    expect(data().rowCount).toBe(1)
    expect(srv.calls[0]!.url).toBe(`https://dash.test/d/rentals/api/sheets/${SHEET_ID}?range=%27All+Listings%27`)
    expect(useLiveStatus.getState().state).toBe('live')
    const before = changes
    await l.refresh(false)
    expect(changes).toBe(before)
    rows.push(['5 Pine Rd', true, true, 2300])
    await l.refresh(false)
    expect(changes).toBe(before + 1)
    expect(data().rowCount).toBe(2)
    const katie = data().columns.find((c) => c.name === 'Katie')!
    expect(katie.values).toEqual([false, true])
  })

  it('keeps a selected row that is still in the sheet and drops one that left it', async () => {
    const project = rentalProject()
    const live = buildPublishBundle(project).manifest.live!
    useApp.getState().setProject(project)
    const rows: unknown[][] = [
      ['12 Oak St', false, true, 2495],
      ['5 Pine Rd', true, true, 2300]
    ]
    const srv = fakeServer(rows)
    const l = startLive(live, { base: 'https://dash.test/d/rentals/', fetch: srv.fetchImpl, visible: () => false })
    stop = l.stop
    await l.refresh(true)
    const id = (address: string) => ({ fields: [{ expr: columnExpr('Listings', 'Address'), value: address }] })
    useInteraction.getState().setCrossFilter('p1', { source: 't', identities: [id('12 Oak St'), id('5 Pine Rd')] })
    rows[0]![1] = true
    await l.refresh(false)
    expect(useInteraction.getState().crossFilter.p1?.identities.length).toBe(2)
    rows.pop()
    await l.refresh(false)
    expect(useInteraction.getState().crossFilter.p1?.identities).toEqual([id('12 Oak St')])
    rows.pop()
    await l.refresh(false)
    expect(useInteraction.getState().crossFilter.p1).toBeUndefined()
    useInteraction.getState().setCrossFilter('p1', undefined)
  })

  it('writes a checkbox through the dashboard server', async () => {
    const srv = fakeServer([])
    const api = sheetsApi('https://dash.test/d/rentals/', srv.fetchImpl)
    expect(await api.write({ spreadsheetId: SHEET_ID, sheet: 'All Listings', keyColumn: 'Address', key: '12 Oak St', column: 'Katie', value: true })).toEqual({ cell: "'All Listings'!B2", by: 'owner@example.com' })
    expect(srv.calls[0]).toEqual({ url: `https://dash.test/d/rentals/api/sheets/${SHEET_ID}/write`, method: 'POST', body: { sheet: 'All Listings', keyColumn: 'Address', key: '12 Oak St', column: 'Katie', value: true } })
  })

  it('says why the sheet could not be read', async () => {
    const api = sheetsApi('https://dash.test/d/rentals/', (async () => new Response(JSON.stringify({ error: 'Sign in with Google first.' }), { status: 401 })) as typeof fetch)
    await expect(api.request({ kind: 'gsheets-meta', spreadsheetId: SHEET_ID })).rejects.toThrow(/Sign in with Google first. Your sign-in may have expired/)
  })
})
