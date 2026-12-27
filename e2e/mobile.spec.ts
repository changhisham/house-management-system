import { expect, test } from '@playwright/test'
import { signIn, users } from './helpers'

test('phones get the bottom navigation and the More sheet', async ({ page }) => {
  await signIn(page, users.chloe)
  const nav = page.getByRole('navigation', { name: 'Primary' })
  await expect(nav).toBeVisible()
  for (const item of ['Home', 'Balances', 'Bills', 'Chores', 'More']) await expect(nav.getByText(item, { exact: true })).toBeVisible()
  await nav.getByText('More', { exact: true }).click()
  const more = page.getByRole('dialog', { name: 'More' })
  await expect(more).toBeVisible()
  await more.getByRole('link', { name: 'Maintenance' }).click({ timeout: 10_000 })
  await expect(page.getByRole('heading', { name: 'Maintenance' })).toBeVisible()
})

test('More can be closed after scrolling, and after reopening it scrolled', async ({ page }) => {
  await signIn(page, users.chloe)
  const more = page.getByRole('dialog', { name: 'More' })
  const close = more.getByRole('button', { name: 'Close' })
  for (const visit of ['first', 'reopened']) {
    await page.getByRole('navigation', { name: 'Primary' }).getByText('More', { exact: true }).click()
    await expect(more).toBeVisible()
    if (visit === 'first') await more.evaluate((el) => el.scrollTo(0, 600))
    await expect.poll(() => more.evaluate((el) => el.scrollTop)).toBeGreaterThan(100)
    await expect(close, `${visit}: close button is on screen`).toBeInViewport({ ratio: 1 })
    await close.click()
    await expect(more).toBeHidden()
  }
})

test('nothing overflows sideways on a phone', async ({ page }) => {
  await signIn(page, users.aiman)
  for (const path of ['/', '/balances', '/chores', '/calendar', '/reports']) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(1)
  }
})
