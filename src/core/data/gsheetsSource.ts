/**
 * Tables loaded from Google Sheets (GoogleSheets.Contents, ../m/lib/gsheets.ts): which spreadsheet and sheet a table
 * reads, read from its Power Query text. Published dashboards refresh these tables live from their server, and table
 * visuals write checkbox columns back to the sheet (../report/writeBack.ts).
 *
 * Only a query that reads one sheet by navigation (`Source{[name="Sheet",ItemKind="Table"]}`) and nothing else is
 * treated as live: the published dashboard runs it again in the browser, so it must not need other queries,
 * parameters or sources. A sheet header is matched to a model column by the column's source name, so a column renamed
 * in Power Query after its header was promoted is not written back (the server says which header it could not find).
 */
import type { SemanticModel, TableDef } from '../model/types'
import { spreadsheetIdOf } from '../m/lib/gsheets.ts'
import { tableQuery } from './refresh'
import { listQueries } from './queries'

export interface SheetSource {
  spreadsheetId: string
  /** the sheet title or named range the query navigates to */
  sheet: string
  itemKind: 'Table' | 'DefinedName'
  /** the query reads nothing else, so a published dashboard can run it again */
  live: boolean
  /** why it is not live */
  reason?: string
}

const CONTENTS = /GoogleSheets\.Contents\s*\(\s*"((?:[^"]|"")*)"\s*\)/g
const NAV = /\{\s*\[\s*name\s*=\s*"((?:[^"]|"")*)"\s*,\s*ItemKind\s*=\s*"(Table|DefinedName)"\s*\]\s*\}/g
const OTHER_SOURCE = /\b(?:Sql\.Databases?|File\.Contents|Folder\.(?:Files|Contents)|Web\.Contents|OData\.Feed|Excel\.Workbook|Csv\.Document|PostgreSQL\.Database|MySQL\.Database|SQLite\.Database|DuckDB\.Database|Firestore\.\w+|AmazonS3\.Contents|Lakehouse\.\w+|SharePoint\.\w+|Value\.NativeQuery)\s*\(/

const unquote = (s: string) => s.replace(/""/g, '"')
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The sheet a table's query reads, or null when it does not read Google Sheets. */
export function sheetSourceOf(model: SemanticModel, table: TableDef | string): SheetSource | null {
  const t = typeof table === 'string' ? model.tables.find((x) => x.name === table) : table
  if (!t) return null
  const q = tableQuery(model, t)
  if (!q || 'error' in q) return null
  const urls = [...q.source.matchAll(CONTENTS)].map((m) => unquote(m[1]!))
  if (!urls.length) return null
  const ids = [...new Set(urls.map(spreadsheetIdOf).filter((x): x is string => !!x))]
  const navs = [...q.source.matchAll(NAV)].map((m) => ({ name: unquote(m[1]!), kind: m[2] as 'Table' | 'DefinedName' }))
  if (ids.length !== 1 || !navs.length) return null
  const out: SheetSource = { spreadsheetId: ids[0]!, sheet: navs[0]!.name, itemKind: navs[0]!.kind, live: true }
  const others = listQueries(model).filter((x) => x.name !== t.name && new RegExp(`(^|[^A-Za-z0-9_."])(${escapeRe(x.name)}|#"${escapeRe(x.name.replace(/"/g, '""'))}")($|[^A-Za-z0-9_"])`).test(q.source))
  if (navs.length > 1 || new Set(urls).size > 1) Object.assign(out, { live: false, reason: 'it reads more than one sheet' })
  else if (OTHER_SOURCE.test(q.source)) Object.assign(out, { live: false, reason: 'it also reads another data source' })
  else if (others.length) Object.assign(out, { live: false, reason: `it uses ${others.map((x) => x.name).join(', ')}` })
  return out
}

/** Tables a published dashboard can refresh from Google Sheets. */
export function liveSheetTables(model: SemanticModel): Array<{ table: string } & SheetSource> {
  const out: Array<{ table: string } & SheetSource> = []
  for (const t of model.tables) {
    const s = sheetSourceOf(model, t)
    if (s) out.push({ table: t.name, ...s })
  }
  return out
}

/** The sheet header of a model column (its Power Query source name). */
export function sheetHeaderOf(model: SemanticModel, table: string, column: string): string | null {
  const c = model.tables.find((t) => t.name === table)?.columns.find((x) => x.name === column)
  if (!c || c.kind !== 'data') return null
  return c.sourceColumn ?? c.name
}
