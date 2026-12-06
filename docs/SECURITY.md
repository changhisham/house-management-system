# HomeBase security model

HomeBase holds a household's money records, chores, messages and files. This page describes how that data is protected, and what was checked in the Phase 6 review.

## Principles

1. **The database enforces everything.** The browser is untrusted. Every rule (who can see what, who can change what, what a valid amount is) lives in PostgreSQL, so a modified client or a direct API call can't get around it.
2. **Members see only their own household.** Row-level security (RLS) on every table limits reads to active members of the row's household. Notifications and push subscriptions are limited further, to the person they belong to.
3. **Financial writes go through functions.** Members have no `INSERT`/`UPDATE`/`DELETE` on any money table. Changes go through `SECURITY DEFINER` functions that check membership, validate input, lock the right rows and write an audit trail. Recorded money is immutable: mistakes are voided or reversed, never edited away.
4. **No secrets in the browser.** The app ships only the Supabase URL, the anon key and (optionally) the public VAPID key, all public by design. The service-role key and the VAPID private key exist only as Edge Function secrets.

## What the automated audit checks

`tests/integration/security.test.ts` runs on every test run, against a database with Supabase's default privileges mirrored:

| Rule | Why |
|---|---|
| Every table has RLS on | A forgotten policy can't expose a table |
| Every view is `security_invoker` | Views can't bypass RLS |
| `anon` has no privileges on any table or view | Signed-out visitors read and write nothing |
| `anon` can call only `invitation_preview` | The one public endpoint shows an invite's house name, without the token hash |
| Every `SECURITY DEFINER` function pins `search_path` | Prevents search-path hijacking |
| Internal helpers (triggers, `notify`, turn generation, push dispatch, ledger internals) aren't callable by users | Users can't forge notifications or ledger rows |
| Members write directly only to profiles, house name/address, settings, categories and file metadata, each with a household-scoped write policy | Everything else goes through validated functions |
| The invitation token hash and push subscription keys are never readable | Stops invite takeover and push spoofing |

Other suites cover household isolation for every module, overpayment and duplicate-submit protection, immutability, and the "reports never count transfers" rule.

## Findings from the Phase 6 review

| Finding | Fix |
|---|---|
| Supabase's default privileges gave `anon`/`authenticated` `TRUNCATE`, `TRIGGER` and `REFERENCES` on every view (low risk: views expose nothing to `anon` and can't be truncated) | Revoked on all views, and default privileges changed so future tables and views don't get them (migration `20261210000001`) |
| `vercel.json` was invalid JSON (an unescaped `\.` in the rewrite rule), so deploys would have failed | Fixed, and the rewrite now also lets `push-sw.js` and the manifest through |
| An ambiguous PostgREST embed (`household_members` → `profiles` has two foreign keys) made the household fail to load for everyone | Embed names its key; `tests/integration/embeds.test.ts` checks every embed against the schema |
| A login stored in the browser for a deleted account showed a data error instead of the sign-in page | Dead sessions are detected (startup check and on any request) and signed out locally |

## Accounts and passwords

* **Passwords:** at least 8 characters, with a letter and a number. When someone signs up or sets a new password, the app checks it against Have I Been Pwned using its k-anonymity range API: only the first 5 characters of the password's SHA-1 hash leave the browser, and responses are padded. A password found in a breach is refused. The check fails open (if the service is unreachable, sign-up continues), and it runs in the browser; Supabase's server-side leaked-password check requires the Pro plan.
* **Two-step login (optional, per person):** authenticator-app codes (TOTP) via Supabase Auth, set up under Settings → Security. Once someone turns it on, the database refuses a password-only (`aal1`) session for all of their household data: `is_household_member`, `is_household_owner`, `require_member`, `shares_household_with`, `is_my_member`, `create_household` and `accept_invitation` all require `aal2` (migration `20261211000001`). Every RLS policy, storage policy and RPC goes through those, so the API can't be used to get around the app's code screen. People who haven't turned it on are unaffected.
* **Lost authenticator:** whoever administers the Supabase project removes the factor under Authentication → Users, and the person sets it up again.

## Files

* Private bucket `household-files` (25 MB limit, PDF/images/text/CSV only). Object paths start with the household id and storage policies check membership of that household.
* Files are opened with signed URLs valid for 60 seconds.
* Any member can rename or recategorise a file; only the uploader or the owner can remove it.

## Web Push

* The database hands each new notification to the `send-push` Edge Function through `pg_net`, authenticated with a random shared secret kept in Supabase Vault (`push_dispatch_secret`). The function rejects any other caller (constant-time comparison) and has JWT verification off because its caller is the database.
* The function reads only the notification and that person's subscriptions, using the service role. Payloads contain the title, short body and an in-app link, nothing more.
* Expired subscriptions (HTTP 404/410) are deleted, and subscriptions that keep failing are dropped after 10 attempts.
* The service worker only ever opens pages of the app's own origin when a notification is clicked.
* Push is best-effort: if it fails, the change that caused it still succeeds.

## Browser hardening (Vercel headers)

A strict Content-Security-Policy (scripts only from the app's origin, network only to the app and `*.supabase.co`, no framing), plus HSTS, `X-Frame-Options: DENY`, `nosniff`, a strict Referrer-Policy and a Permissions-Policy. The service worker never caches API, auth or storage responses.

## Settings to check in the Supabase dashboard

These live outside the repo:

1. **Authentication → Sign In / Providers → Email:** keep *Confirm email* on, and turn on **leaked password protection**. Set the minimum password length to 8 (the app's forms require 8 characters with a letter and a number).
2. **Authentication → URL Configuration:** set the Site URL to the production domain, and list only your own domains under Redirect URLs.
3. **Authentication → Rate limits:** keep the defaults or tighten them.
4. Run **Advisors → Security** after each deploy. Expected warnings: the signed-in RPCs are callable by `authenticated` (by design, since they check membership inside), and `invitation_preview` is callable by `anon`.

## Reporting a problem

Contact the house owner, the person who deployed HomeBase.
