import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { adoptLegacyProfile } from './legacyProfile'

describe('settings folder from Lumen', () => {
  it('is copied to the Celestory folder once, without caches', () => {
    const base = mkdtempSync(join(tmpdir(), 'celestory-profile-'))
    mkdirSync(join(base, 'Lumen', 'Cache'), { recursive: true })
    writeFileSync(join(base, 'Lumen', 'recent.json'), '[]')
    writeFileSync(join(base, 'Lumen', 'Cache', 'x'), 'x')
    const target = join(base, 'Celestory')
    expect(adoptLegacyProfile(target)).toBe(true)
    expect(readFileSync(join(target, 'recent.json'), 'utf8')).toBe('[]')
    expect(existsSync(join(target, 'Cache'))).toBe(false)
    expect(adoptLegacyProfile(target)).toBe(false)
  })
})
