import { describe, expect, it } from 'vitest'
import { buildPublishBundle, PUBLISH_BUNDLE, REMOVED_QUERY, type PublishManifest } from '../bundle'
import { openWbi } from '../../io/open'
import { liveSheetTables, sheetSourceOf } from '../../data/gsheetsSource'
import { parseWriteBack, resolveWrite, setWriteBack, writeBackOf, writeBackProblem, writeBackTargets } from '../../report/writeBack'
import { dataSourcesOf } from '../../data/queries'
import { LISTINGS_M, SHEET_ID, rentalModel, rentalProject, rentalReport } from './liveFixture'

describe('Google Sheets tables', () => {
  it('finds the spreadsheet and sheet a query reads', () => {
    const m = rentalModel()
    expect(sheetSourceOf(m, 'Listings')).toEqual({ spreadsheetId: SHEET_ID, sheet: 'All Listings', itemKind: 'Table', live: true })
    expect(sheetSourceOf(m, 'Budget')).toBeNull()
    expect(dataSourcesOf(m).filter((s) => s.kind === 'gsheets')).toMatchObject([{ kind: 'gsheets', spreadsheetId: SHEET_ID }])
  })

  it('keeps a query that also reads other sources or queries out of live refresh', () => {
    const m = rentalModel()
    m.tables[0]!.partitions[0]!.expression = LISTINGS_M.replace(/#"Changed Type"$/, 'Table.Combine({#"Changed Type", Budget})')
    expect(sheetSourceOf(m, 'Listings')).toMatchObject({ live: false, reason: 'it uses Budget' })
    m.tables[0]!.partitions[0]!.expression = LISTINGS_M.replace('Source = ', 'Other = Csv.Document(File.Contents("x.csv")),\n    Source = ')
    expect(liveSheetTables(m)[0]).toMatchObject({ table: 'Listings', live: false, reason: 'it also reads another data source' })
  })
})

describe('write-back settings', () => {
  it('round-trips the annotation and drops it when empty', () => {
    const v: any = { name: 'x' }
    setWriteBack(v, { key: 'T.Id', columns: ['T.Done', 'T.Done'] })
    expect(writeBackOf(v)).toEqual({ key: 'T.Id', columns: ['T.Done'] })
    setWriteBack(v, undefined)
    expect(v.annotations).toBeUndefined()
    expect(parseWriteBack('{"columns":[1,"a"]}')).toEqual({ columns: ['a'] })
    expect(parseWriteBack('nope')).toBeUndefined()
  })

  it('keeps the icon and color of each checkbox column, and drops what it cannot draw', () => {
    const v: any = { name: 'x' }
    setWriteBack(v, { key: 'T.Id', columns: ['T.Like', 'T.Done'], styles: { 'T.Like': { icon: 'heart', color: '#C8553D' }, 'T.Done': { icon: 'check' }, 'T.Gone': { icon: 'star' } } })
    expect(writeBackOf(v)).toEqual({ key: 'T.Id', columns: ['T.Like', 'T.Done'], styles: { 'T.Like': { icon: 'heart', color: '#C8553D' } } })
    expect(parseWriteBack({ columns: ['a'], styles: { a: { icon: 'skull', color: 'red' } } })).toEqual({ columns: ['a'] })
    expect(parseWriteBack({ columns: ['a'], styles: { a: { icon: 'star' } } })).toEqual({ columns: ['a'], styles: { a: { icon: 'star' } } })
  })

  it('resolves a checkbox to its sheet cell coordinates', () => {
    const p = rentalProject()
    const v = p.report!.pages[0]!.visuals[0]!.json
    expect(resolveWrite(p.model, v, 'Listings.Katie')).toEqual({ table: 'Listings', spreadsheetId: SHEET_ID, sheet: 'All Listings', keyColumn: 'Address', column: 'Katie' })
    expect(resolveWrite(p.model, v, 'Listings.Rent')).toMatch(/not set up/)
    expect(writeBackProblem(p.model, 'Listings', 'Rent')).toMatch(/not a True\/False/)
    expect(writeBackProblem(p.model, 'Budget', 'Cap')).toMatch(/not loaded from Google Sheets/)
    setWriteBack(v, { columns: ['Listings.Katie'] })
    expect(resolveWrite(p.model, v, 'Listings.Katie')).toMatch(/row key/)
  })

  it('lists every target of the report once', () => {
    const p = rentalProject()
    expect(writeBackTargets(p.model, p.report)).toEqual([{ spreadsheetId: SHEET_ID, sheet: 'All Listings', keyColumn: 'Address', columns: ['Katie', 'Josh'] }])
    expect(writeBackTargets(p.model, rentalReport(false))).toEqual([])
  })
})

describe('publishing a live dashboard', () => {
  it('keeps the sheet query and declares what the server may read and write', async () => {
    const p = rentalProject()
    const b = buildPublishBundle(p, { now: new Date('2026-12-17T00:00:00Z') })
    expect(b.manifest.live).toEqual({
      tables: ['Listings'],
      sheets: [{ spreadsheetId: SHEET_ID, ranges: ["'All Listings'"] }],
      writeBack: [{ spreadsheetId: SHEET_ID, sheet: 'All Listings', keyColumn: 'Address', columns: ['Katie', 'Josh'] }],
      refreshSeconds: 10
    } satisfies PublishManifest['live'])
    expect(b.summary.liveTables).toEqual(['Listings'])
    expect(b.summary.warnings.join(' ')).toMatch(/live from Google Sheets/)
    const opened = await openWbi(b.files[PUBLISH_BUNDLE] as Uint8Array, undefined)
    const parts = (n: string) => opened.model.tables.find((t) => t.name === n)!.partitions[0]!.expression
    expect(parts('Listings')).toContain('GoogleSheets.Contents')
    expect(parts('Budget')).toBe(REMOVED_QUERY)
  })

  it('publishes a still dashboard when asked', () => {
    const b = buildPublishBundle(rentalProject(), { live: false })
    expect(b.manifest.live).toBeUndefined()
    expect(b.summary.liveTables).toEqual([])
  })
})
