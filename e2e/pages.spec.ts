/**
 * Opens every page, one detail page of each kind and every form, on a
 * desktop and a phone screen, and fails if anything crashes, spills off
 * the screen sideways, or a form is wider than its box. This is the check
 * that would have caught the blank calendar and the cut-off split forms.
 */
import { expect, test, type Page } from '@playwright/test'
import { signIn, users } from './helpers'

const PAGES = [
  '/', '/balances', '/rent', '/bills', '/bills?tab=repeating', '/expenses', '/chores', '/chores?tab=rotations', '/chores?tab=history',
  '/calendar', '/calendar?view=agenda', '/notices', '/notes', '/remarks', '/maintenance', '/inventory', '/documents', '/reports', '/notifications',
  '/members', '/activity', '/settings', '/settings?tab=profile', '/settings?tab=security', '/settings?tab=household', '/settings?tab=money',
  '/settings?tab=reminders', '/settings?tab=notifications', '/settings?tab=categories', '/settings?tab=appearance',
]
const DETAIL = /^\/(bills|expenses|rent|chores|notices|remarks|maintenance|inventory|calendar\/events)\/[0-9a-f-]{36}$/

const FORMS: Array<{ page: string; open: RegExp; split?: boolean; menu?: RegExp }> = [
  { page: '/bills', open: /^Add bill$/, split: true },
  { page: '/bills?tab=repeating', open: /^Repeat a bill$/, split: true },
  { page: '/expenses', open: /^Add expense$/, split: true },
  { page: '/calendar', open: /^New event$/ },
  { page: '/maintenance', open: /^Report repair$/ },
  { page: '/inventory', open: /^Add item$/ },
  { page: '/remarks', open: /^Raise something$/ },
  { page: '/notices', open: /^Post notice$/ },
  { page: '/notes', open: /^Add note$/ },
  { page: '/members', open: /^Invite housemate$/ },
  { page: '/chores', open: /^New/, menu: /One-off chore/ },
  { page: '/chores', open: /^New/, menu: /Rotation/ },
]

const SIZES = [
  { name: 'desktop', width: 1400, height: 900 },
  { name: 'phone', width: 390, height: 844 },
]

async function problems(page: Page) {
  return page.evaluate(() => {
    const out: string[] = []
    const main = document.querySelector('main')?.innerText ?? ''
    if (main.includes('Something went wrong on this page')) out.push('page crashed (error screen shown)')
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`scrolls sideways by ${document.documentElement.scrollWidth - window.innerWidth}px`)
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
    if (dialog && dialog.scrollWidth > dialog.clientWidth + 1) out.push(`form is ${dialog.scrollWidth - dialog.clientWidth}px wider than its box`)
    return out
  })
}

for (const size of SIZES) {
  test.describe(`every page on ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } })

    test('pages and detail pages render without crashing', async ({ page }) => {
      test.setTimeout(180_000)
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await signIn(page, users.aiman)
      const details = new Map<string, string>()
      const failures: string[] = []
      for (const path of PAGES) {
        errors.length = 0
        await page.goto(path)
        await page.waitForLoadState('networkidle')
        for (const href of await page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href') ?? ''))) {
          const m = href.match(DETAIL)
          if (m && !details.has(m[1])) details.set(m[1], href)
        }
        const p = [...(await problems(page)), ...errors.map((e) => `error: ${e}`)]
        if (p.length) failures.push(`${path}: ${p.join('; ')}`)
      }
      for (const [kind, href] of details) {
        errors.length = 0
        await page.goto(href)
        await page.waitForLoadState('networkidle')
        const p = [...(await problems(page)), ...errors.map((e) => `error: ${e}`)]
        if (p.length) failures.push(`${kind} detail: ${p.join('; ')}`)
      }
      expect(details.size, 'found detail pages to open').toBeGreaterThanOrEqual(6)
      expect(failures).toEqual([])
    })

    test('every form opens and fits, including percentage and custom splits', async ({ page }) => {
      test.setTimeout(180_000)
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await signIn(page, users.aiman)
      const failures: string[] = []
      for (const f of FORMS) {
        errors.length = 0
        await page.goto(f.page)
        await page.waitForLoadState('networkidle')
        await page.getByRole('button', { name: f.open }).first().click()
        if (f.menu) await page.getByRole('menuitem', { name: f.menu }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog, `${f.page} ${f.open} opens`).toBeVisible()
        const label = `${f.page} ${f.menu ?? f.open}`
        let p = await problems(page)
        if (f.split) {
          for (const mode of ['By %', 'Custom']) {
            await dialog.getByRole('radio', { name: mode }).or(dialog.getByRole('button', { name: mode })).first().click()
            p = [...p, ...(await problems(page)).map((x) => `${mode}: ${x}`)]
          }
        }
        p = [...p, ...errors.map((e) => `error: ${e}`)]
        if (p.length) failures.push(`${label}: ${p.join('; ')}`)
        await page.keyboard.press('Escape')
      }
      expect(failures).toEqual([])
    })
  })
}

test('the month’s dues can be copied as a group message', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await signIn(page, users.aiman)
  await page.getByRole('button', { name: 'Copy reminder' }).click()
  await expect(page.getByText('Reminder copied.')).toBeVisible()
  const text = await page.evaluate(() => navigator.clipboard.readText())
  const month = new Date().toLocaleDateString('en-MY', { month: 'long', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' })
  expect(text).toContain(`*Rent & bills: ${month}*`)
  // The demo internet bill is paid in advance, so it's on the dashboard, but wifi isn't paid to the sender.
  await expect(page.getByText('(Unifi 300Mbps)').first()).toBeVisible()
  expect(text).not.toContain('Unifi')
  // Each total still matches its own breakdown.
  const cents = (s: string) => Math.round(Number(s.replace(/,/g, '')) * 100)
  const people = [...text.split('💸')[0].matchAll(/^\*.+: RM\s([\d,.]+)\*\r?\n(.+)$/gm)]
  expect(people.length).toBeGreaterThan(0)
  for (const [, total, items] of people) {
    expect([...items.matchAll(/RM\s([\d,.]+)/g)].reduce((a, m) => a + cents(m[1]), 0)).toBe(cents(total))
  }
  // Shared expenses go by the shop, or by their own name when no shop is saved.
  expect(text).toContain('(Harvey Norman)')
  expect(text).not.toContain('New rice cooker')
  expect(text).toContain('(Water dispenser refill x4)')
  // This month's rent is already in the totals, so it must not be asked for again as a debt.
  expect(text).not.toContain(`(Rent ${month})`)
})
