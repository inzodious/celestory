/**
 * Write-back from table visuals to Google Sheets (`Celestory_WriteBack`).
 *
 * A table visual whose columns come from a table loaded with GoogleSheets.Contents can show True / False columns as
 * checkboxes; ticking one writes the value to the same cell of the sheet. The visual's `annotations` (visualContainer:
 * `{ name, value }` strings Power BI Desktop keeps and ignores) hold `Celestory_WriteBack`, a JSON object:
 *
 *   { "key": "<queryRef of the row key column>", "columns": ["<queryRef of a checkbox column>", …],
 *     "styles": { "<queryRef>": { "icon": "check" | "heart" | "star", "color": "#C8553D" } } }
 *
 * `styles` is optional: how a column's box is drawn (a tick box by default; a heart or a star for a "like" or a
 * favourite) and its color when ticked.
 *
 * The key column identifies the row in the sheet (its value must be unique there, e.g. a listing URL or an id). Both
 * have to be columns of the same Google Sheets table. Power BI shows the columns as plain True / False.
 */
import type { SemanticModel } from '../model/types'
import type { ReportDocument } from './types'
import { fieldInfo } from './sq'
import { sheetHeaderOf, sheetSourceOf } from '../data/gsheetsSource'

export const WRITE_BACK_ANNOTATION = 'Celestory_WriteBack'

export type WriteBackIcon = 'check' | 'heart' | 'star'

export const WRITE_BACK_ICONS: WriteBackIcon[] = ['check', 'heart', 'star']

/** How one checkbox column is drawn. */
export interface WriteBackStyle {
  icon?: WriteBackIcon
  /** color of the ticked box (hex) */
  color?: string
}

export interface WriteBackConfig {
  key?: string
  columns: string[]
  /** per checkbox column (queryRef): its icon and color */
  styles?: Record<string, WriteBackStyle>
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

function parseStyles(raw: unknown, columns: string[]): Record<string, WriteBackStyle> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, WriteBackStyle> = {}
  for (const ref of columns) {
    const v = (raw as Record<string, any>)[ref]
    if (!v || typeof v !== 'object') continue
    const st: WriteBackStyle = {}
    if (WRITE_BACK_ICONS.includes(v.icon) && v.icon !== 'check') st.icon = v.icon
    if (typeof v.color === 'string' && HEX.test(v.color)) st.color = v.color
    if (st.icon || st.color) out[ref] = st
  }
  return Object.keys(out).length ? out : undefined
}

/** A write-back target as a published dashboard declares it (manifest `live.writeBack`). */
export interface WriteBackTarget {
  spreadsheetId: string
  sheet: string
  keyColumn: string
  columns: string[]
}

/** One resolved cell write, before the row is looked up in the sheet. */
export interface ResolvedWrite {
  table: string
  spreadsheetId: string
  sheet: string
  keyColumn: string
  column: string
}

export function parseWriteBack(value: unknown): WriteBackConfig | undefined {
  let o: any = value
  if (typeof value === 'string') {
    try {
      o = JSON.parse(value)
    } catch {
      return undefined
    }
  }
  if (!o || typeof o !== 'object') return undefined
  const columns: string[] = Array.isArray(o.columns) ? [...new Set<string>(o.columns.filter((c: unknown): c is string => typeof c === 'string' && !!c))] : []
  if (!columns.length) return undefined
  const styles = parseStyles(o.styles, columns)
  return { ...(typeof o.key === 'string' && o.key ? { key: o.key } : {}), columns, ...(styles ? { styles } : {}) }
}

export function writeBackOf(visualJson: any): WriteBackConfig | undefined {
  const list = visualJson?.annotations
  if (!Array.isArray(list)) return undefined
  return parseWriteBack(list.find((x: any) => x && x.name === WRITE_BACK_ANNOTATION)?.value)
}

/** Sets (or, with undefined / no columns, removes) the visual's write-back annotation. */
export function setWriteBack(visualJson: any, cfg: WriteBackConfig | undefined): void {
  const list: any[] = Array.isArray(visualJson.annotations) ? visualJson.annotations : []
  const i = list.findIndex((x) => x && x.name === WRITE_BACK_ANNOTATION)
  if (!cfg || !cfg.columns.length) {
    if (i >= 0) list.splice(i, 1)
    if (!list.length) delete visualJson.annotations
    else visualJson.annotations = list
    return
  }
  const styles = parseStyles(cfg.styles, cfg.columns)
  const value = JSON.stringify({ ...(cfg.key ? { key: cfg.key } : {}), columns: cfg.columns, ...(styles ? { styles } : {}) })
  if (i >= 0) list[i] = { name: WRITE_BACK_ANNOTATION, value }
  else list.push({ name: WRITE_BACK_ANNOTATION, value })
  visualJson.annotations = list
}

/** The model column a projection of the visual reads (columns only: a measure or an aggregation can't be written). */
function columnOf(visualJson: any, queryRef: string): { table: string; column: string } | null {
  for (const bucket of Object.values<any>(visualJson?.visual?.query?.queryState ?? {})) {
    for (const p of bucket?.projections ?? []) {
      if (p?.queryRef !== queryRef) continue
      const info = fieldInfo(p.field)
      return info.kind === 'column' && info.table && info.property ? { table: info.table, column: info.property } : null
    }
  }
  return null
}

/** Why a column can't be a checkbox write-back column, or null when it can. */
export function writeBackProblem(model: SemanticModel, table: string, column: string): string | null {
  const t = model.tables.find((x) => x.name === table)
  const c = t?.columns.find((x) => x.name === column)
  if (!t || !c) return `${table}[${column}] is not in the model.`
  const src = sheetSourceOf(model, t)
  if (!src) return `${table} is not loaded from Google Sheets.`
  if (src.itemKind !== 'Table') return `${table} reads a named range; write-back needs a whole sheet.`
  if (c.dataType !== 'boolean') return `${column} is not a True/False column.`
  if (!sheetHeaderOf(model, table, column)) return `${column} is not a column of the sheet.`
  return null
}

/** Where a checkbox of the visual writes, or an error message. */
export function resolveWrite(model: SemanticModel, visualJson: any, queryRef: string): ResolvedWrite | string {
  const cfg = writeBackOf(visualJson)
  if (!cfg?.columns.includes(queryRef)) return 'This column is not set up for write-back.'
  const target = columnOf(visualJson, queryRef)
  if (!target) return 'Only columns can be written back.'
  const problem = writeBackProblem(model, target.table, target.column)
  if (problem) return problem
  if (!cfg.key) return 'Choose the row key first: right-click the header of a column that is unique in the sheet ▸ Use as write-back row key.'
  const key = columnOf(visualJson, cfg.key)
  if (!key || key.table !== target.table) return 'The row key must be a column of the same table.'
  const src = sheetSourceOf(model, target.table)!
  return { table: target.table, spreadsheetId: src.spreadsheetId, sheet: src.sheet, keyColumn: sheetHeaderOf(model, key.table, key.column) ?? key.column, column: sheetHeaderOf(model, target.table, target.column)! }
}

/** Every write-back target of the report, merged per sheet and key (the published manifest's allow-list). */
export function writeBackTargets(model: SemanticModel, report: ReportDocument | undefined): WriteBackTarget[] {
  const byTarget = new Map<string, WriteBackTarget>()
  for (const page of report?.pages ?? []) {
    for (const v of page.visuals) {
      const cfg = writeBackOf(v.json)
      if (!cfg) continue
      for (const ref of cfg.columns) {
        const w = resolveWrite(model, v.json, ref)
        if (typeof w === 'string') continue
        const k = JSON.stringify([w.spreadsheetId, w.sheet, w.keyColumn])
        const t = byTarget.get(k) ?? { spreadsheetId: w.spreadsheetId, sheet: w.sheet, keyColumn: w.keyColumn, columns: [] }
        if (!t.columns.includes(w.column)) t.columns.push(w.column)
        byTarget.set(k, t)
      }
    }
  }
  return [...byTarget.values()]
}
