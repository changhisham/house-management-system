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

test('nothing overflows sideways on a phone', async ({ page }) => {
  await signIn(page, users.aiman)
  for (const path of ['/', '/balances', '/chores', '/calendar', '/reports']) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(1)
  }
})
