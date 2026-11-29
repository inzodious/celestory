import { describe, expect, it } from 'vitest'
import { currentAnnotationName, currentObjectKey, migrateLegacyNames, migrateLegacySidecars } from './brand'

describe('legacy Lumen names', () => {
  it('maps annotation names and object keys', () => {
    expect(currentAnnotationName('Lumen_Motion')).toBe('Celestory_Motion')
    expect(currentAnnotationName('PBI_Other')).toBe('PBI_Other')
    expect(currentObjectKey('lumenSlicer')).toBe('celestorySlicer')
    expect(currentObjectKey('lumens')).toBe('lumens')
    expect(currentObjectKey('title')).toBe('title')
  })

  it('rewrites a visual in place', () => {
    const visual = {
      annotations: [{ name: 'Lumen_Style', value: 'x' }, { name: 'Other', value: 'y' }],
      visual: {
        visualType: 'lumenCodeVisualC0DE5A1E7B3F4E2A9D6C8B1F0E4A7D3C',
        objects: { lumenCode: [{ properties: { lumenCodeFormat: { expr: { Literal: { Value: "'html'" } } } } }], title: [] }
      }
    }
    expect(migrateLegacyNames(visual)).toBe(true)
    expect(visual.annotations.map((a) => a.name)).toEqual(['Celestory_Style', 'Other'])
    expect(visual.visual.visualType).toBe('celestoryCodeVisualC0DE5A1E7B3F4E2A9D6C8B1F0E4A7D3C')
    const objects = visual.visual.objects as Record<string, Array<{ properties: Record<string, unknown> }>>
    expect(Object.keys(objects).sort()).toEqual(['celestoryCode', 'title'])
    expect(Object.keys(objects['celestoryCode']![0]!.properties)).toEqual(['celestoryCodeFormat'])
  })

  it('keeps a new key over its legacy twin and reports no change for current files', () => {
    const o: Record<string, unknown> = { lumenLayout: 'old', celestoryLayout: 'new' }
    migrateLegacyNames(o)
    expect(o).toEqual({ celestoryLayout: 'new' })
    expect(migrateLegacyNames({ annotations: [{ name: 'Celestory_Style', value: 'x' }] })).toBe(false)
  })

  it('renames sidecar files', () => {
    const files: Record<string, string> = { 'diagramLayout.lumen.json': 'a', 'sampleData.lumen.json': 'b', 'sampleData.celestory.json': 'c', '.platform': 'd' }
    migrateLegacySidecars(files)
    expect(files).toEqual({ 'diagramLayout.celestory.json': 'a', 'sampleData.celestory.json': 'c', '.platform': 'd' })
  })
})
