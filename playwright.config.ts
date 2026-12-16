/**
 * End-to-end tests. They need a Supabase stack loaded with the migrations
 * and the demo seed, and never touch production:
 *
 *   npm run e2e:local      starts a local Supabase (Docker), resets it,
 *                          seeds the demo house, then runs these tests
 *   npm run e2e            runs against E2E_SUPABASE_URL / E2E_SUPABASE_ANON_KEY
 *                          (a throwaway stack you've seeded yourself)
 */
import { defineConfig, devices } from '@playwright/test'

const url = process.env.E2E_SUPABASE_URL
const key = process.env.E2E_SUPABASE_ANON_KEY
if (!url || !key) throw new Error('Set E2E_SUPABASE_URL and E2E_SUPABASE_ANON_KEY, or run `npm run e2e:local`.')
if (/gfkactrtzvjlwcsfuauk/.test(url) && !process.env.E2E_ALLOW_REMOTE) {
  throw new Error('Refusing to run end-to-end tests against the live project. Use a local or throwaway stack.')
}

const PORT = 5179

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  // On GitHub, failures also appear as annotations on the commit.
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // A stuck click fails with its location instead of a bare test timeout.
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    screenshot: 'only-on-failure',
    locale: 'en-MY',
    timezoneId: 'Asia/Kuala_Lumpur',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile\.spec/ },
    { name: 'mobile', use: { ...devices['iPhone 14'], browserName: 'chromium' }, testMatch: /mobile\.spec/ },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    port: PORT,
    reuseExistingServer: false,
    env: { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: key, VITE_VAPID_PUBLIC_KEY: '' },
  },
})
