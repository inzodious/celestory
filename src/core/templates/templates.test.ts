import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPORT_TEMPLATES, projectFromTemplate } from './index'
import { refreshProject } from '../data/refresh'
import type { RefreshHost } from '../data/fetcher'
import { createEngine } from '../engine/engine'
import type { QueryEngine } from '../engine/api'
import { parseSampleDataset, sampleDatasetModel, SAMPLE_DATA_FILE } from '../sample/dataset'
import { referencedEntities, reportSampleDataOn, visualSampleSpec } from '../sample/spec'

function readTemplate(id: string): Record<string, Uint8Array> {
  const root = join(__dirname, id)
  const out: Record<string, Uint8Array> = {}
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n)
      if (statSync(p).isDirectory()) walk(p)
      else out[relative(root, p).split('\\').join('/')] = new Uint8Array(readFileSync(p))
    }
  }
  walk(root)
  return out
}

function runSampleQuery(engine: QueryEngine, query: any) {
  const groupBy: any[] = []
  const values: any[] = []
  for (const role of Object.values<any>(query.queryState))
    for (const p of role.projections) {
      if (p.field.Measure) values.push({ id: p.queryRef, expr: { kind: 'sq', expr: p.field } })
      else groupBy.push({ kind: 'sq', expr: p.field })
    }
  return engine.summarize({ groupBy, values })
}

const offline: RefreshHost = {
  fs: { readFile: async () => new Uint8Array(), readText: async () => '', writeFile: async () => undefined, list: async () => [], exists: async () => false, stat: async () => null, mkdirp: async () => undefined, remove: async () => undefined },
  now: () => new Date(Date.UTC(2026, 10, 18, 15, 30)),
  localOffsetMinutes: 0,
  connectors: {} as RefreshHost['connectors']
}

describe('gallery templates', () => {
  const gallery = REPORT_TEMPLATES
  const CELESTORY_FONTS = /barlow|roboto condensed|open sans/gi

  it('eleven designs, each with a style, a compatibility flag and Celestory-only features listed when they have any', () => {
    expect(gallery.length).toBe(11)
    expect(new Set(gallery.map((t) => t.style)).size).toBe(11)
    for (const t of gallery) {
      expect(t.compatibility === 'powerbi' || t.compatibility === 'celestory').toBe(true)
      expect((t.celestoryFeatures?.length ?? 0) > 0).toBe(t.compatibility === 'celestory')
    }
    expect(gallery.filter((t) => t.compatibility === 'celestory').map((t) => t.id)).toEqual(['orbital', 'blacktop', 'aurora', 'regolith'])
  })

  for (const tpl of gallery) {
    describe(tpl.name, () => {
      it('a template, not a dataset: only the two default measure tables, refreshed offline, and sample data on', async () => {
        const p = projectFromTemplate(tpl, readTemplate(tpl.id))
        expect(p.diagnostics).toEqual([])
        expect(p.source.kind).toBe('new')
        const r = await refreshProject(p, offline)
        expect(r.tables.filter((t) => !t.ok)).toEqual([])
        expect(p.model.tables.map((t) => t.name)).toEqual(['_measures_kpi', '_measures_format'])
        expect(p.model.tables.map((t) => t.measures.map((m) => m.name))).toEqual([['kpi_blank'], ['fmt_blank']])
        expect(p.model.tables.every((t) => t.columns.every((c) => c.isHidden))).toBe(true)
        expect(p.model.relationships).toEqual([])
        expect(reportSampleDataOn(p.report!.report)).toBe(true)
      })

      it('every visual is empty; its sample resolves in the sample dataset and returns data', () => {
        const p = projectFromTemplate(tpl, readTemplate(tpl.id))
        const ds = parseSampleDataset(p.model.sidecarFiles?.[SAMPLE_DATA_FILE])
        expect(ds, 'sampleData.celestory.json').toBeDefined()
        const { model, data } = sampleDatasetModel(ds!)
        const engine = createEngine(model, data)
        for (const t of model.tables)
          for (const ms of t.measures) expect(engine.evaluateScalar(`[${ms.name}]`).value, `${tpl.name} [${ms.name}]`).not.toBeNull()
        const tables = new Set(model.tables.map((t) => t.name))
        const files = readTemplate(tpl.id)
        const res = Object.keys(files).filter((k) => k.includes('/RegisteredResources/')).map((k) => k.split('/').pop())
        let samples = 0
        for (const pg of p.report!.pages) {
          const pageImg = JSON.stringify(pg.json.objects ?? {}).match(/"ItemName":"([^"]+)"/g) ?? []
          for (const m of pageImg) expect(res).toContain(m.slice(12, -1))
          for (const v of pg.visuals) {
            expect(v.json.visual?.query, `${tpl.name}: ${v.name} has fields`).toBeUndefined()
            expect(referencedEntities(v.json.visual).size, `${tpl.name}: ${v.name} names a field outside its sample`).toBe(0)
            for (const m of JSON.stringify(v.json.visual?.objects ?? {}).match(/"ItemName":"([^"]+)"/g) ?? []) expect(res).toContain(m.slice(12, -1))
            const spec = visualSampleSpec(v.json)
            if (!spec?.query) continue
            samples++
            for (const e of referencedEntities(spec)) expect(tables, `${tpl.name}: ${e}`).toContain(e)
            for (const role of Object.values<any>(spec.query.queryState))
              for (const pr of role.projections) expect(engine.describeField(pr.field), `${tpl.name}: ${pr.queryRef}`).toBeDefined()
            const rows = runSampleQuery(engine, spec.query).rows
            expect(rows.length, `${tpl.name}: ${v.name}`).toBeGreaterThan(0)
          }
        }
        expect(samples).toBeGreaterThan(4)
      })

      it(tpl.compatibility === 'powerbi' ? 'uses no Celestory-only effects or fonts (Power BI compatible)' : 'uses Celestory-only effects', () => {
        const p = projectFromTemplate(tpl, readTemplate(tpl.id))
        const styled = p.report!.pages.flatMap((pg) => pg.visuals).filter((v) => (v.json.annotations ?? []).some((a: any) => a.name === 'Celestory_Style'))
        const text = JSON.stringify(p.report!.pages.map((pg) => pg.visuals.map((v) => v.json)))
        const theme = JSON.stringify(p.report!.resources ? Object.values(p.report!.resources).filter((r) => r.path.endsWith(`${tpl.id}.json`)).map((r) => new TextDecoder().decode(r.bytes)) : [])
        expect(theme.length).toBeGreaterThan(500)
        if (tpl.compatibility === 'powerbi') {
          expect(styled).toEqual([])
          // fonts bundled with Celestory that Power BI Desktop does not offer
          expect(text.match(CELESTORY_FONTS) ?? []).toEqual([])
          expect(theme.match(CELESTORY_FONTS) ?? []).toEqual([])
        } else expect(styled.length).toBeGreaterThan(0)
      })
    })
  }
})
