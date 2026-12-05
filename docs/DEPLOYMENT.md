# Deploying HomeBase

Target: **Supabase** (database, auth, storage, edge function) + **Vercel** (static frontend). Allow about 30 minutes.

## 1. Create the Supabase project

1. Create a project at <https://supabase.com> (choose the region closest to you, e.g. Singapore for Malaysia).
2. Install the CLI and link it:
   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   ```
3. Apply the migrations (schema, RLS, functions, reference data, storage bucket):
   ```bash
   npx supabase db push --linked
   ```
   Alternatively, paste each file in `supabase/migrations/` into the SQL editor **in order**.

## 2. Lock down authentication

Dashboard → **Authentication**:

* **Sign In / Providers → Email:** enabled. **Allow new users to sign up: OFF**. Without this, anyone could register (they would have no role and would see the "No access yet" screen, but turn it off anyway).
* **Password strength:** minimum length 10, require letters + digits.
* **URL Configuration:** Site URL `https://<your-domain>`. Redirect URLs: `https://<your-domain>/auth/accept-invite` and `https://<your-domain>/auth/update-password`.
* **Email templates:** optionally brand the *Invite user* and *Reset password* emails. Configure a custom SMTP provider for production delivery.

## 3. Deploy the invite function

```bash
npx supabase secrets set SITE_URL=https://<your-domain>
npx supabase functions deploy invite-admin
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are injected by Supabase. The service-role key never reaches the browser.

## 4. Create the first Owner

1. Dashboard → **Authentication → Users → Add user → Create new user**: enter your email and a strong password. Tick *Auto confirm*.
2. SQL editor:
   ```sql
   select public.bootstrap_owner('you@example.com');
   ```
   `bootstrap_owner` cannot be executed by app users. Only the SQL editor (postgres/service role) can call it.
3. Sign in to the app. On first login you'll be sent to **Settings** to create your property.

Further administrators are invited from **Administrators → Invite administrator**.

## 5. Deploy the frontend to Vercel

1. Push this repository to GitHub, GitLab or Bitbucket and import it in Vercel. The framework is detected from `vercel.json`.
2. Environment variables (Production + Preview):
   * `VITE_SUPABASE_URL` = `https://<ref>.supabase.co`
   * `VITE_SUPABASE_ANON_KEY` = anon/publishable key
   * `VITE_APP_VERSION` = e.g. `1.0.0` (optional)
3. Deploy. `vercel.json` provides SPA rewrites, long-cache headers for hashed assets, `no-cache` for `sw.js`, and security headers (HSTS, CSP, frame-deny).
4. If you use a custom domain, update the Supabase Site URL and redirect URLs (step 2) and `SITE_URL` (step 3).

> **CSP note:** `connect-src` allows `https://*.supabase.co`. If you self-host Supabase on another domain, add it to the CSP in `vercel.json`.

## 6. Backups

* Enable daily backups (included on paid plans) or **Point-in-Time Recovery** in Supabase.
* **Settings → Backup** in the app downloads a JSON snapshot of every table the admin can read. It contains personal and financial data, so store it encrypted.
* Storage files live in the private `documents` bucket. Back it up separately if required (e.g. `supabase storage cp` or the S3-compatible API).

## 7. Optional: scheduled notifications

Notifications are generated when admins open the app. To generate them on a schedule as well, enable `pg_cron` and add a job that calls `refresh_notifications` for each active admin. The function relies on `auth.uid()`, so wrap it in a service function that sets `request.jwt.claim.sub` for each admin.

## 8. Installing on iPhone

1. Open the site in **Safari**.
2. Tap **Share → Add to Home Screen → Add**.
3. Launch HomeBase from the home screen. It opens full screen and keeps you signed in.

Android/Chrome: use the browser menu → **Install app**. Desktop Chrome/Edge: use the install icon in the address bar.

Offline, the app shell and screens already loaded in that session remain viewable, and all changes are disabled until you reconnect. Financial data is never written to the device cache.

## 9. Demo data (non-production only)

```bash
psql "$DATABASE_URL" -f supabase/seeds/demo_seed.sql    # adds "[DEMO] Taman Desa Residence"
psql "$DATABASE_URL" -f supabase/seeds/demo_reset.sql   # removes only demo-tagged properties
```

Demo data is never loaded by migrations, and `config.toml` disables automatic seeding.

## 10. Pre-production checklist

- [ ] Sign-up disabled; redirect URLs set; custom SMTP configured
- [ ] `invite-admin` deployed and `SITE_URL` set; test-invite a Viewer and confirm they cannot record payments
- [ ] Upload a document, preview it, and confirm the raw storage URL is not publicly reachable
- [ ] Record → reverse a payment; confirm the receipt, balances and activity log
- [ ] Finalize an allocation; confirm the bill amount can no longer be edited
- [ ] Run Supabase **Advisors** (Security + Performance) and resolve any findings
- [ ] Backups / PITR enabled
- [ ] Install the PWA on a phone; toggle airplane mode and confirm the offline banner appears and writes are blocked
