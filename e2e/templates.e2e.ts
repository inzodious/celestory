/**
 * Start screen → Gallery: the template cards with their Power BI compatible / Celestory only badges and filter; a
 * Power BI compatible design (Boardroom) and a Celestory-only one (Orbital, glass panels from Celestory_Style) each open as a
 * new unsaved report; the designs' empty visuals draw their sample data.
 * `CELESTORY_E2E_SHOTS=<dir>` additionally saves screenshots of the start screen, the gallery and the new reports.
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Page } from 'playwright-core'
import { useCelestory, waitIdle, celestoryEval, pageTabs } from './harness'

const SHOTS = process.env['CELESTORY_E2E_SHOTS'] ?? ''

/** Show the start screen afresh (it remounts on the welcome view) and switch it to the gallery. */
async function openGallery(page: Page) {
  await celestoryEval(page, (l) => {
    l.useShell.getState().setStartScreen(false)
  })
  await celestoryEval(page, (l) => {
    l.useShell.getState().setStartScreen(true)
  })
  const start = page.getByRole('dialog', { name: /Welcome to Celestory/ })
  await start.getByRole('button', { name: /^Gallery/ }).click()
  await start.locator('.wbi-gallery__card').first().waitFor({ state: 'visible' })
  return start
}

describe('template gallery', () => {
  const celestory = useCelestory({ route: { start: '1' } })

  it('lists the templates with compatibility badges and filters them', async () => {
    const { page } = celestory()
    const start = page.getByRole('dialog', { name: /Welcome to Celestory/ })
    await start.waitFor({ state: 'visible' })
    await start.getByRole('button', { name: /^Gallery/ }).click()
    const cards = start.locator('.wbi-gallery__card')
    await expect.poll(() => cards.count()).toBe(11)
    await expect.poll(() => start.locator('.wbi-gallery__badge.is-celestory').count()).toBe(4)
    // every card has its rendered preview
    await expect.poll(() => start.locator('.wbi-gallery__thumb img').count()).toBe(11)
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'gallery-all.png') })
    await start.getByRole('radio', { name: /^Celestory only/ }).click()
    await expect.poll(() => cards.count()).toBe(4)
    expect(await start.locator('.wbi-gallery__name').allTextContents()).toEqual(['Orbital', 'Blacktop', 'Aurora', 'Regolith'])
    await start.getByRole('radio', { name: /^Power BI compatible/ }).click()
    await expect.poll(() => cards.count()).toBe(7)
    await start.getByRole('radio', { name: /^All/ }).click()
    await expect.poll(() => cards.count()).toBe(11)
  })

  it('opens a Power BI compatible design: no data tables, its empty visuals draw the designed sample', async () => {
    const { page } = celestory()
    const start = await openGallery(page)
    await page.evaluate(() => (document.body.dataset.wbiReady = '0'))
    await start.getByRole('button', { name: /^Boardroom:/ }).click()
    await waitIdle(page)
    await start.waitFor({ state: 'detached' })
    expect(await pageTabs(page)).toEqual(['Overview', 'Segments'])
    const info = await celestoryEval(page, (l) => {
      const p = l.useApp.getState().project!
      return { name: p.name, kind: p.source.kind, tables: p.model.tables.map((t) => t.name) }
    })
    expect(info).toEqual({ name: 'Boardroom', kind: 'new', tables: ['_measures_kpi', '_measures_format'] })
    await expect.poll(() => page.locator('.wbi-page .wbi-vc[data-sample="report"]').count()).toBeGreaterThan(4)
    await expect.poll(() => page.getByText('Quarterly Performance Review', { exact: true }).count()).toBe(1)
    await expect.poll(() => page.getByText('$490.4M', { exact: true }).count()).toBe(1)
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'boardroom.png') })
    expect(await celestoryEval(page, (l) => l.errors.filter((e) => !/Warning:/.test(e)).length)).toBe(0)
  })

  it('opens a Celestory-only design: frosted-glass panels from Celestory_Style', async () => {
    const { page } = celestory()
    const start = await openGallery(page)
    await page.evaluate(() => (document.body.dataset.wbiReady = '0'))
    await start.getByRole('button', { name: /^Orbital:/ }).click()
    await waitIdle(page)
    await start.waitFor({ state: 'detached' })
    expect(await pageTabs(page)).toEqual(['Mission Control'])
    const glass = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.wbi-vc-box')].filter((b) => b.style.backdropFilter.startsWith('blur(')).length)
    expect(glass).toBeGreaterThanOrEqual(7)
    await expect.poll(() => page.getByText('97.92%', { exact: true }).count()).toBe(1)
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'orbital.png') })
    expect(await celestoryEval(page, (l) => l.errors.filter((e) => !/Warning:/.test(e)).length)).toBe(0)
  })
})
