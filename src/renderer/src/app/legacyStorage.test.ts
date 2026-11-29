import { describe, expect, it } from 'vitest'
import { migrateLegacyStorage } from './legacyStorage'

function memoryStorage(init: Record<string, string>): Storage {
  const m = new Map(Object.entries(init))
  return {
    get length() {
      return m.size
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear()
  }
}

describe('settings saved by Lumen', () => {
  it('move to celestory.* keys and keep a newer setting that already exists', () => {
    const s = memoryStorage({ 'lumen.panes': '{"a":1}', 'lumen.options': 'old', 'celestory.options': 'new', 'wbi.recentColors': '[]' })
    expect(migrateLegacyStorage(s)).toBe(1)
    expect(s.getItem('celestory.panes')).toBe('{"a":1}')
    expect(s.getItem('celestory.options')).toBe('new')
    expect(s.getItem('lumen.panes')).toBeNull()
    expect(s.getItem('wbi.recentColors')).toBe('[]')
  })
})
