import { mkdtempSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AccessDeniedError, AccessGuard, isSafeExternalUrl, webSource, type AccessQuestion } from './access'

function setup(answer: boolean | ((q: AccessQuestion) => boolean) = false) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'celestory-access-')))
  const home = join(base, 'home')
  const appData = join(base, 'appdata')
  const reports = join(home, 'reports')
  const other = join(base, 'elsewhere')
  for (const d of [home, appData, reports, other]) mkdirSync(d, { recursive: true })
  writeFileSync(join(reports, 'Sales.pbix'), 'x')
  writeFileSync(join(other, 'secret.txt'), 'x')
  const asked: AccessQuestion[] = []
  const make = () =>
    new AccessGuard({
      storeFile: join(appData, 'access.json'),
      roots: [appData],
      home,
      ask: async (q) => {
        asked.push(q)
        return typeof answer === 'function' ? answer(q) : answer
      }
    })
  return { base, home, appData, reports, other, asked, guard: make(), make }
}

describe('AccessGuard: files', () => {
  it('allows the app folders and the folder of a picked file, and asks for anything else', async () => {
    const t = setup(false)
    expect(await t.guard.allowed(join(t.appData, 'recent.json'))).toBe(true)
    expect(await t.guard.allowed(join(t.reports, 'Sales.pbix'))).toBe(false)
    await t.guard.grantFile(join(t.reports, 'Sales.pbix'))
    await t.guard.check(join(t.reports, 'Sales.Report', 'definition', 'report.json'), 'write')
    await t.guard.check(join(t.reports, 'data.xlsx'), 'read')
    expect(t.asked).toEqual([])
    await expect(t.guard.check(join(t.other, 'secret.txt'), 'read')).rejects.toBeInstanceOf(AccessDeniedError)
    expect(t.asked).toMatchObject([{ kind: 'folder', mode: 'read', folder: t.other }])
  })

  it('asks once per folder: concurrent requests share the answer, a refusal is kept for the session', async () => {
    const t = setup(false)
    const a = t.guard.check(join(t.other, 'a.csv'), 'read')
    const b = t.guard.check(join(t.other, 'b.csv'), 'read')
    await Promise.all([expect(a).rejects.toThrow(/wasn't allowed/), expect(b).rejects.toThrow(/wasn't allowed/)])
    await expect(t.guard.check(join(t.other, 'c.csv'), 'read')).rejects.toThrow()
    expect(t.asked.length).toBe(1)
  })

  it('remembers an allowed folder across runs', async () => {
    const t = setup(true)
    await t.guard.check(join(t.other, 'secret.txt'), 'read')
    expect(JSON.parse(readFileSync(join(t.appData, 'access.json'), 'utf8')).folders).toEqual([{ kind: 'tree', path: t.other }])
    const again = t.make()
    expect(await again.allowed(join(t.other, 'more', 'x.csv'))).toBe(true)
  })

  it('a file in the home folder allows only its project siblings, not the whole home folder', async () => {
    const t = setup(false)
    writeFileSync(join(t.home, 'Budget.pbip'), '{}')
    await t.guard.grantFile(join(t.home, 'Budget.pbip'))
    expect(await t.guard.allowed(join(t.home, 'Budget.Report', 'definition.pbir'))).toBe(true)
    expect(await t.guard.allowed(join(t.home, 'Budget.SemanticModel', 'model.bim'))).toBe(true)
    expect(await t.guard.allowed(join(t.home, '.ssh', 'id_ed25519'))).toBe(false)
    expect(await t.guard.allowed(join(t.home, 'reports', 'Sales.pbix'))).toBe(false)
  })

  it('picking the home folder itself grants nothing', async () => {
    const t = setup(false)
    await t.guard.grantFolder(t.home)
    expect(await t.guard.allowed(join(t.home, 'x.csv'))).toBe(false)
  })

  it('a symbolic link inside an allowed folder does not lead outside it', async () => {
    const t = setup(false)
    await t.guard.grantFolder(t.reports)
    symlinkSync(t.other, join(t.reports, 'link'))
    expect(await t.guard.allowed(join(t.reports, 'link', 'secret.txt'))).toBe(false)
    expect(await t.guard.allowed(join(t.reports, '..', '..', 'elsewhere', 'secret.txt'))).toBe(false)
  })

  it('trusts everything in automation runs', async () => {
    const t = setup(false)
    const g = new AccessGuard({ storeFile: join(t.appData, 'a.json'), roots: [], ask: async () => false, trustAll: true })
    await g.check(join(t.other, 'secret.txt'), 'read')
    await g.checkSource('web|https://example.com', 'https://example.com')
  })
})

describe('AccessGuard: sources', () => {
  it('asks before the first request to a new source and remembers an allowed one', async () => {
    const t = setup(true)
    await t.guard.checkSource('web|https://api.example.com', 'https://api.example.com')
    await t.guard.checkSource('web|https://api.example.com', 'https://api.example.com')
    expect(t.asked).toEqual([{ kind: 'source', key: 'web|https://api.example.com', label: 'https://api.example.com' }])
    expect(await t.make().checkSource('web|https://api.example.com', 'x')).toBeUndefined()
  })

  it('a refused source fails the request', async () => {
    const t = setup(false)
    await expect(t.guard.checkSource('postgresql|db.example.com', 'the PostgreSQL server db.example.com')).rejects.toThrow(/didn't connect to the PostgreSQL server db.example.com/)
  })
})

describe('links and sources', () => {
  it('opens web and mail links only', () => {
    expect(isSafeExternalUrl('https://learn.microsoft.com/power-bi/')).toBe(true)
    expect(isSafeExternalUrl('mailto:someone@example.com')).toBe(true)
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'smb://host/share', 'ms-settings:', '/usr/bin/xterm', 42]) expect(isSafeExternalUrl(bad)).toBe(false)
  })

  it('a web source is its origin', () => {
    expect(webSource('https://api.example.com/v1/items?x=1')).toEqual({ key: 'web|https://api.example.com', label: 'https://api.example.com' })
    expect(webSource('ftp://example.com/file')).toBeNull()
  })
})
