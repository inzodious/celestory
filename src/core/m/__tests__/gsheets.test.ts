import { describe, expect, it } from "vitest";
import { MError, evaluateQuery, runWithData, toJs, type DataRequest, type GSheetsGrid, type GSheetsMeta } from "../index.ts";
import { sheetRange, spreadsheetIdOf } from "../lib/gsheets.ts";

const ID = "1AbC-d_E";
const URL = `https://docs.google.com/spreadsheets/d/${ID}/edit?gid=0#gid=0`;

const meta: GSheetsMeta = {
  properties: { title: "Shortlist" },
  sheets: [
    { properties: { sheetId: 0, title: "Overview", sheetType: "GRID" } },
    { properties: { sheetId: 7, title: "All Listings", sheetType: "GRID" } },
    { properties: { sheetId: 9, title: "Chart1", sheetType: "OBJECT" } },
  ],
  namedRanges: [{ namedRangeId: "nr1", name: "Rents" }],
};

const s = (v: string) => ({ effectiveValue: { stringValue: v } });
const n = (v: number, type?: string) => ({ effectiveValue: { numberValue: v }, ...(type ? { effectiveFormat: { numberFormat: { type } } } : {}) });
const b = (v: boolean) => ({ effectiveValue: { boolValue: v } });

const listings: GSheetsGrid = {
  sheets: [
    {
      data: [
        {
          rowData: [
            { values: [s("Address"), s("Katie"), s("Rent"), s("Added"), s("Checked")] },
            { values: [s("12 Oak St"), b(false), n(2495, "CURRENCY"), n(46372, "DATE"), n(46373.5, "DATE_TIME")] },
            { values: [s("9 Elm Ct"), b(true), n(2400)] },
            {},
          ],
        },
      ],
    },
  ],
};

async function run(source: string, log: DataRequest[] = []) {
  return runWithData(
    (host) => {
      const ev = evaluateQuery(source, { host, previewSteps: false });
      if (!ev.result.ok) throw new MError(ev.result.error.reason, ev.result.error.message);
      return toJs(ev.result.value);
    },
    async (req) => {
      log.push(req);
      if (req.kind === "gsheets-meta") return meta;
      if (req.kind === "gsheets-values" && req.range === "'All Listings'") return listings;
      if (req.kind === "gsheets-values" && req.range === "Rents") return { sheets: [{ data: [{ rowData: [{ values: [n(1)] }, { values: [n(2)] }] }] }] };
      throw new Error(`unexpected ${JSON.stringify(req)}`);
    },
  );
}

describe("GoogleSheets.Contents", () => {
  it("reads the spreadsheet id from its address", () => {
    expect(spreadsheetIdOf(URL)).toBe(ID);
    expect(spreadsheetIdOf("https://example.com/spreadsheets/d/x")).toBeNull();
    expect(sheetRange("Bob's sheet")).toBe("'Bob''s sheet'");
  });

  it("lists sheets and named ranges like Power BI's connector", async () => {
    const t = (await run(`Table.SelectColumns(GoogleSheets.Contents("${URL}"), {"name", "SheetorRangeId", "ItemKind", "ItemName", "IsLeaf"})`)) as unknown[];
    expect(t).toEqual([
      { name: "Overview", SheetorRangeId: 0, ItemKind: "Table", ItemName: "Table", IsLeaf: true },
      { name: "All Listings", SheetorRangeId: 7, ItemKind: "Table", ItemName: "Table", IsLeaf: true },
      { name: "Rents", SheetorRangeId: "nr1", ItemKind: "DefinedName", ItemName: "Table", IsLeaf: true },
    ]);
  });

  it("navigates to one sheet without listing the spreadsheet", async () => {
    const log: DataRequest[] = [];
    const rows = (await run(
      `let
        Source = GoogleSheets.Contents("${URL}"),
        Sheet = Source{[name="All Listings",ItemKind="Table"]}[Data],
        Promoted = Table.PromoteHeaders(Sheet, [PromoteAllScalars=true])
      in
        Promoted`,
      log,
    )) as Record<string, unknown>[];
    expect(log.map((r) => r.kind)).toEqual(["gsheets-values"]);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ Address: "12 Oak St", Katie: false, Rent: 2495 });
    expect(rows[1]).toMatchObject({ Address: "9 Elm Ct", Katie: true, Rent: 2400, Added: "", Checked: "" });
    expect(rows[2]).toEqual({ Address: "", Katie: "", Rent: "", Added: "", Checked: "" });
  });

  it("turns date-formatted numbers into dates and date-times", async () => {
    const v = (await run(`GoogleSheets.Contents("${URL}"){[name="All Listings",ItemKind="Table"]}[Data]{1}`)) as Record<string, unknown>;
    expect(String(v.Column4)).toMatch(/^2026-12-16/);
    expect(String(v.Column5)).toMatch(/^2026-12-17T12:00/);
  });

  it("reads named ranges", async () => {
    expect(await run(`GoogleSheets.Contents("${URL}"){[name="Rents",ItemKind="DefinedName"]}[Data][Column1]`)).toEqual([1, 2]);
  });

  it("refuses an address that is not a Google Sheets one", async () => {
    await expect(run(`GoogleSheets.Contents("https://example.com/x")`)).rejects.toThrow(/not a Google Sheets address/);
  });
});
