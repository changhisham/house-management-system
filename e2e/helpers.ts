import { expect, type Page } from '@playwright/test'

export const PASSWORD = 'HomeBase-demo-2026'
export const users = {
  aiman: 'aiman@demo.homebase.test',
  ben: 'ben@demo.homebase.test',
  chloe: 'chloe@demo.homebase.test',
}

export async function signIn(page: Page, email: string, next = '/') {
  await page.goto(`/login?next=${encodeURIComponent(next)}`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  // The house name sits in the sidebar, which is hidden on phones; the
  // account menu is in the header at every size.
  await expect(page, `${email} is still on the sign-in page`).not.toHaveURL(/\/login/, { timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible()
}

export async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login/)
}

/** A short unique suffix so repeated runs never collide. */
export const tag = () => `E2E ${Date.now().toString(36).slice(-5)}`
