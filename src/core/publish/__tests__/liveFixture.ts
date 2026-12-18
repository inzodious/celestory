import { emptyDataStore, tableFromRows } from '../../model/data'
import { emptyModel, type SemanticModel } from '../../model/types'
import { emptyReport, type ReportDocument } from '../../report/types'
import type { ProjectDocument } from '../../project'
import { setWriteBack } from '../../report/writeBack'

export const SHEET_ID = '1AbCdEfGhIjKlMnOp_qr-st'
export const SHEET_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`

export const LISTINGS_M = `let
    Source = GoogleSheets.Contents("${SHEET_URL}"),
    #"All Listings_Table" = Source{[name="All Listings",ItemKind="Table"]}[Data],
    #"Promoted Headers" = Table.PromoteHeaders(#"All Listings_Table", [PromoteAllScalars=true]),
    #"Changed Type" = Table.TransformColumnTypes(#"Promoted Headers",{{"Address", type text}, {"Katie", type logical}, {"Josh", type logical}, {"Rent", Int64.Type}})
in
    #"Changed Type"`

const col = (name: string, dataType: 'string' | 'boolean' | 'int64') => ({ name, dataType, kind: 'data' as const, sourceColumn: name })

export function rentalModel(): SemanticModel {
  const m = emptyModel()
  m.compatibilityLevel = 1600
  m.tables.push({
    name: 'Listings',
    columns: [col('Address', 'string'), col('Katie', 'boolean'), col('Josh', 'boolean'), col('Rent', 'int64')],
    measures: [{ name: 'Listings Count', expression: 'COUNTROWS(Listings)' }],
    hierarchies: [],
    partitions: [{ name: 'Listings', sourceType: 'm', mode: 'import', expression: LISTINGS_M }]
  })
  m.tables.push({
    name: 'Budget',
    columns: [col('Cap', 'int64')],
    measures: [],
    hierarchies: [],
    partitions: [{ name: 'Budget', sourceType: 'm', mode: 'import', expression: 'let\n    Source = Sql.Database("server", "db")\nin\n    Source' }]
  })
  return m
}

const proj = (table: string, column: string) => ({ field: { Column: { Expression: { SourceRef: { Entity: table } }, Property: column } }, queryRef: `${table}.${column}` })

export function rentalReport(writeBack = true): ReportDocument {
  const r = emptyReport()
  r.pages[0].json.displayName = 'Shortlist'
  const json: any = {
    name: 'table1',
    position: { x: 20, y: 20, width: 600, height: 300 },
    visual: { visualType: 'tableEx', query: { queryState: { Values: { projections: [proj('Listings', 'Address'), proj('Listings', 'Katie'), proj('Listings', 'Josh'), proj('Listings', 'Rent')] } } } }
  }
  if (writeBack) setWriteBack(json, { key: 'Listings.Address', columns: ['Listings.Katie', 'Listings.Josh'] })
  r.pages[0].visuals.push({ name: 'table1', json })
  return r
}

export function rentalProject(writeBack = true): ProjectDocument {
  const data = emptyDataStore()
  data.tables.set('Listings', tableFromRows(['Address', 'Katie', 'Josh', 'Rent'], ['string', 'boolean', 'boolean', 'int64'], [['12 Oak St', false, true, 2495], ['9 Elm Ct', true, false, 2400]]))
  data.tables.set('Budget', tableFromRows(['Cap'], ['int64'], [[2600]]))
  for (const t of data.tables.keys()) data.status.set(t, { state: 'loaded', source: 'query', rowCount: data.tables.get(t)!.rowCount })
  return { id: 'rental', name: 'Rentals', source: { kind: 'new' }, model: rentalModel(), data, report: rentalReport(writeBack), diagnostics: [], dirty: false }
}
