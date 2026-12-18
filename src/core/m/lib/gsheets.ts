/**
 * GoogleSheets.Contents(url): Power BI's Google Sheets connector. Its navigation table follows the connector's own
 * Power Query source (GoogleSheets.pq): `name`, `SheetorRangeId`, `Data`, `ItemKind` ("Table" for each sheet,
 * "DefinedName" for each named range), `ItemName`, `IsLeaf`, keyed on `name` + `ItemKind`, so a query Power BI
 * Desktop generated (`Source{[name="Sheet1",ItemKind="Table"]}[Data]`) runs here unchanged and the other way round.
 *
 * `Data` is the range's grid as Table.FromRows (Column1…ColumnN, type any): empty cells are "" (as in Power BI),
 * rows are padded to the widest row, numbers formatted as dates / times become dates / times. The host answers with
 * the Sheets API's own JSON (desktop: main-process connector with the stored Google credential; a published
 * dashboard: its Celestory Server), so the conversion below is the only one.
 */
import { MError } from "../errors.ts";
import type { GSheetsCell, GSheetsGrid, GSheetsMeta } from "../host.ts";
import { Lazy, MDate, MDateTime, MRecord, MTable, MTime, T, type Cell, type MValue } from "../values.ts";
import { navTable } from "./sources.ts";
import { text, type LibContext, type Library } from "./util.ts";

const MS_PER_DAY = 86_400_000;
/** Days from the spreadsheet epoch (1899-12-30) to 1970-01-01. */
const SERIAL_EPOCH = 25_569;

export const GSHEETS_NAV_COLUMNS = ["name", "SheetorRangeId", "Data", "ItemKind", "ItemName", "IsLeaf"];

/** The spreadsheet id of a Google Sheets URL (`https://docs.google.com/spreadsheets/d/<id>/…`), or null. */
export function spreadsheetIdOf(url: string): string | null {
  const m = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/.exec(url.trim());
  return m ? m[1]! : null;
}

/** A sheet title as an A1 range (`'All Listings'`). */
export function sheetRange(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

function serialValue(n: number, type: string | undefined): MValue {
  switch (type) {
    case "DATE":
      return new MDate(Math.floor(n) - SERIAL_EPOCH);
    case "TIME":
      return new MTime(Math.round((n - Math.floor(n)) * MS_PER_DAY));
    case "DATE_TIME":
      return new MDateTime(Math.round((n - SERIAL_EPOCH) * MS_PER_DAY));
    default:
      return n;
  }
}

export function gsheetCell(c: GSheetsCell | undefined): MValue {
  const v = c?.effectiveValue;
  if (!v) return "";
  if (v.numberValue !== undefined) return serialValue(v.numberValue, c?.effectiveFormat?.numberFormat?.type);
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.boolValue !== undefined) return v.boolValue;
  if (v.errorValue) throw new MError("DataFormat.Error", v.errorValue.message || v.errorValue.type || "The cell holds an error.");
  return "";
}

/** The grid of a `gsheets-values` answer as Power BI's Table.FromRows (errors stay in their cells). */
export function gsheetTable(grid: GSheetsGrid): MTable {
  const rows = grid.sheets?.[0]?.data?.[0]?.rowData ?? [];
  const width = rows.reduce((w, r) => Math.max(w, r.values?.length ?? 0), 0);
  const names = Array.from({ length: width }, (_x, i) => `Column${i + 1}`);
  const body: Cell[][] = rows.map((r) =>
    names.map((_n, i) => {
      const c = r.values?.[i];
      try {
        return gsheetCell(c);
      } catch (e) {
        return new Lazy(() => {
          throw e;
        });
      }
    }),
  );
  return new MTable(names, names.map(() => T.any), body);
}

function contents(ctx: LibContext, url: string): MTable {
  const id = spreadsheetIdOf(url);
  if (!id) throw new MError("Expression.Error", `GoogleSheets.Contents: '${url}' is not a Google Sheets address (https://docs.google.com/spreadsheets/d/…).`, url);
  const data = (range: string) => new Lazy(() => gsheetTable(ctx.host.request({ kind: "gsheets-values", spreadsheetId: id, range }) as GSheetsGrid));
  const sheetRow = (title: string, sheetId: MValue): Cell[] => [title, sheetId, data(sheetRange(title)), "Table", "Table", true];
  const rangeRow = (name: string, rangeId: MValue): Cell[] => [name, rangeId, data(name), "DefinedName", "Table", true];
  const nav = navTable(GSHEETS_NAV_COLUMNS, () => {
    const meta = ctx.host.request({ kind: "gsheets-meta", spreadsheetId: id }) as GSheetsMeta;
    const rows: Cell[][] = [];
    for (const s of meta.sheets ?? []) if (s.properties?.title !== undefined && (s.properties.sheetType ?? "GRID") === "GRID") rows.push(sheetRow(s.properties.title, s.properties.sheetId ?? null));
    for (const r of meta.namedRanges ?? []) if (r.name) rows.push(rangeRow(r.name, r.namedRangeId ?? null));
    return rows;
  });
  // `Source{[name="Sheet1",ItemKind="Table"]}` reads that sheet alone, without listing the spreadsheet
  nav.navLookup = (key) => {
    if (key.names.length !== 2 || !key.has("name") || !key.has("ItemKind")) return undefined;
    const name = key.get("name");
    const kind = key.get("ItemKind");
    if (typeof name !== "string" || (kind !== "Table" && kind !== "DefinedName")) return undefined;
    return new MRecord(GSHEETS_NAV_COLUMNS, kind === "Table" ? sheetRow(name, null) : rangeRow(name, null));
  };
  return nav;
}

export function installGoogleSheets(lib: Library): void {
  lib.def("GoogleSheets.Contents", "url", ([u], ctx) => contents(ctx, text(u!)));
}
