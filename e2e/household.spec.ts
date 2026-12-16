import { expect, test } from '@playwright/test'
import { signIn, signOut, tag, users } from './helpers'

test.describe('signing in', () => {
  test('protected pages send you to sign in, then back where you were', async ({ page }) => {
    await page.goto('/bills')
    await expect(page).toHaveURL(/\/login\?next=%2Fbills/)
    await page.getByLabel('Email').fill(users.aiman)
    await page.getByLabel('Password').fill('HomeBase-demo-2026')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page).toHaveURL(/\/bills$/)
    await expect(page.getByRole('heading', { name: 'Bills & Utilities' })).toBeVisible()
  })

  test('a wrong password is refused with a clear message', async ({ page }) => {
    await page.goto('/login')
    await page.getByLabel('Email').fill(users.ben)
    await page.getByLabel('Password').fill('not-the-password')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('alert')).toContainText('Incorrect email or password')
  })
})

test.describe('the dashboard', () => {
  test('shows the house, balance, rent and chores', async ({ page }) => {
    await signIn(page, users.aiman)
    await expect(page.getByRole('heading', { name: /Good (morning|afternoon|evening), Aiman/ })).toBeVisible()
    await expect(page.getByText('Your balance')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'My chores' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Notice board' })).toBeVisible()
  })
})

test.describe('money flow', () => {
  test('an expense becomes a debt, and repaying it clears it and notifies the payer', async ({ page }) => {
    const what = `${tag()} dish soap`
    // Chloe buys something for RM 30.00, split equally.
    await signIn(page, users.chloe, '/expenses')
    await page.getByRole('button', { name: 'Add expense' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Add a shared expense' })
    await dialog.getByLabel('What was it?').fill(what)
    await dialog.getByLabel('Amount').fill('30.00')
    await dialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Cleaning supplies' }).click()
    await dialog.getByRole('button', { name: 'Add expense' }).click()
    await expect(page.getByRole('heading', { name: what })).toBeVisible()
    await expect(page.getByText('RM 10.00').first()).toBeVisible()
    const expenseUrl = new URL(page.url()).pathname
    await signOut(page)

    // Ben opens the expense: only his own share has a repay button. He pays his RM 10.00.
    await signIn(page, users.ben, expenseUrl)
    await expect(page.getByRole('heading', { name: what })).toBeVisible()
    const repay = page.getByRole('button', { name: 'Record repayment' })
    await expect(repay).toHaveCount(1)
    await repay.click()
    const pay = page.getByRole('dialog', { name: 'Record a repayment' })
    await expect(pay).toBeVisible()
    await pay.getByRole('button', { name: 'Record repayment' }).click()
    await expect(pay).toBeHidden()
    await expect(page.getByRole('button', { name: 'Record repayment' })).toHaveCount(0)
    await signOut(page)

    // Chloe gets a notification.
    await signIn(page, users.chloe)
    await page.getByRole('button', { name: /Notifications/ }).click()
    await expect(page.getByText('Ben paid you RM 10.00').first()).toBeVisible()
  })

  test('the report loads and keeps repayments apart from spending', async ({ page }) => {
    // The "never counted" guarantee itself is proven by tests/integration/phase5.test.ts.
    await signIn(page, users.aiman, '/reports?p=3m')
    await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible()
    await expect(page.getByText('House spending')).toBeVisible()
    await expect(page.getByText(/Not counted as spending/)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Settlement history' })).toBeVisible()
  })
})

test.describe('chores', () => {
  test('ticking a chore moves it to the history, and undo brings it back', async ({ page }) => {
    await signIn(page, users.chloe, '/chores')
    const first = page.getByRole('button', { name: /^Mark “.+” done$/ }).first()
    const label = (await first.getAttribute('aria-label')) ?? ''
    const title = label.replace(/^Mark “/, '').replace(/” done$/, '')
    await first.click()
    await expect(page.getByText(`“${title}” done`)).toBeVisible()
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByRole('button', { name: label }).first()).toBeVisible()
  })

  test('a rotation shows who goes next', async ({ page }) => {
    await signIn(page, users.aiman, '/chores?tab=rotations')
    await expect(page.getByRole('heading', { name: 'Take out the garbage' })).toBeVisible()
    await expect(page.getByText(/Next new turn:/).first()).toBeVisible()
  })
})

test.describe('notice board', () => {
  test('a new notice reaches housemates as unread and shows who has seen it', async ({ page }) => {
    const title = `${tag()} quiet hours`
    await signIn(page, users.ben, '/notices')
    await page.getByRole('button', { name: 'Post notice' }).click()
    const d = page.getByRole('dialog', { name: 'Post a notice' })
    await d.getByLabel('Title').fill(title)
    await d.getByLabel('Message').fill('Exams this week, please keep it down after 10pm.')
    await d.getByRole('button', { name: 'Post' }).click()
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
    await expect(page.getByText('Not yet').first()).toBeVisible()
    await signOut(page)

    await signIn(page, users.aiman)
    await page.getByRole('button', { name: /Notifications/ }).click()
    await expect(page.getByText(title).first()).toBeVisible()
    await page.getByText(title).first().click()
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
  })
})

test.describe('isolation', () => {
  test('a record from the URL that isn’t yours shows not found, not data', async ({ page }) => {
    await signIn(page, users.aiman)
    await page.goto('/bills/00000000-0000-0000-0000-000000000000')
    await expect(page.getByText(/not found|Couldn’t load/i).first()).toBeVisible()
  })
})
