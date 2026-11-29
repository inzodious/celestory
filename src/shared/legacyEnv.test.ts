import { describe, expect, it } from 'vitest'
import { adoptLegacyEnv } from './legacyEnv'

describe('LUMEN_* environment variables', () => {
  it('become CELESTORY_* unless the new name is already set', () => {
    const env: Record<string, string | undefined> = { LUMEN_SAMPLES_DIR: '/s', LUMEN_IT: '1', CELESTORY_IT: '0', PATH: '/bin' }
    expect(adoptLegacyEnv(env)).toEqual(['CELESTORY_SAMPLES_DIR'])
    expect(env['CELESTORY_SAMPLES_DIR']).toBe('/s')
    expect(env['CELESTORY_IT']).toBe('0')
  })
})
