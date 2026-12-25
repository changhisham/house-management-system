# HomeBase

**The shared-house app for housemates who rent together.** Track rent contributions and the landlord payment, split utility bills and shared purchases, see who owes whom in real time, and settle up whenever you like. Share the chores fairly with rotations, and keep the house calendar in one place. Installable on iPhone as a PWA.

Everyone is a tenant. There's no landlord portal and no property management. HomeBase runs your own household.

React 19 · TypeScript · Vite · Tailwind CSS v4 · shadcn/ui · Lucide · Recharts · React Hook Form + Zod · Supabase (PostgreSQL, Auth, Storage) · Vercel

* **Architecture, screens, ER diagram, schema, financial model, roadmap:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

## What's built (all six phases)

| Area | Highlights |
|---|---|
| Accounts & house | Email sign-up and sign-in, password reset, create a house, invite housemates with a private one-time link (WhatsApp / email), owner-only membership management, ownership transfer, leave or delete the house |
| Rent | Per-member contributions snapshotted each month, a rent collector, partial and multiple contributions, landlord payments recorded separately, direct-to-landlord payments auto-offset. A month is **settled** only when the shares are in *and* the landlord is paid |
| Bills & utilities | TNB, water, internet, sewerage… Equal / percentage / custom splits with a live preview. Shares become debts only when someone pays the provider. Bill and receipt attachments |
| Shared expenses | Groceries, cleaning, drinking water, equipment, repairs… Payer, category, receipts, splits |
| Balances & settle up | Your balance, everyone's net, who owes whom, a line-by-line explanation of every balance, repayments allocated oldest-first or to chosen items, net-off of mutual debts, optional fewest-transfers suggestions with reversible **Simplify debts**, voids, reversals, adjustments |
| Chores | One-off chores and repeating **rotations** (daily / weekly / monthly, every *n*) that take turns in a set order. Board grouped by overdue / today / this week, one-tap done with undo, start, skip, cancel, reopen, reassign, priorities, photos, comments, per-chore history and a completion history with a 30-day per-person summary. Covering someone’s turn never changes whose turn is next, and a housemate leaving is removed from rotations without shifting the order |
| Calendar & reminders | Month grid and upcoming list of bills, rent, chores, planned rotation turns and house events (repeating, all-day, reminders), filters, event pages with comments. In-app reminders bell and dashboard panel driven by house settings. **Remind** opens WhatsApp with a ready-written message to the housemate who owes money or has a chore, and **Remind group** puts everyone’s in one message for the house group. **Add to my calendar** exports an .ics file with alarms for phone calendars |
| Notice board | Notices with pins, an **important** flag and per-person read receipts (“Seen by 2 of 3”), unread badges, comments and attachments |
| House notes | Account numbers, passwords and contacts the house needs. Every housemate can see and edit them; whoever added a note, or the owner, can delete it |
| Remarks | Feedback, complaints, suggestions and questions with a discussion thread, a written resolution, dismiss/reopen, and one-click conversion into a chore or a repair |
| Maintenance | Repair requests with photos, quotes and invoices. Tracks who pays (landlord or house), who’s following it up, contractor with click-to-call, visit time (on the calendar and in reminders), estimated and actual cost, and status from reported to fixed. A house-paid repair can be **shared as an expense** in one atomic step |
| Inventory | Shared, personal and landlord’s items with location, condition, quantity, purchase price, shop, serial number and warranty (reminders 30 days before it ends). Link an item to the shared expense it was bought with, report a repair straight from the item, attach the receipt, warranty card and manual, mark items as gone |
| Documents | One library of every file in the house (house documents plus everything attached to bills, expenses, repairs, items, notices…) with categories, search, preview, download, expiry dates with reminders, and the tenancy agreement up front. Only the uploader or the owner can remove a file |
| Reports | Any period (this month to 12 months, year to date, custom): spending by month, by category and by type; each housemate’s share of costs against what they paid upfront; balances now; settlement history; chore completion (done, on time, covered, skipped, overdue). Repayments, net-offs and debt simplification are never counted as spending. Excel export and print |
| Notifications | In-app notifications for what involves you: money you owe, repayments to you, your chore turns, chores given to you or done for you, new notices, comments on your things, repairs, people joining. Live (Realtime), unread badge (also on the installed app icon), mark read, full history page, per-category mute. **Web Push** on phones and desktops, including iPhone once installed to the Home Screen |
| App | Installable PWA with an Install button (and iPhone Add to Home Screen steps), home-screen shortcuts, offline read-only shell, update prompt |
| Integrity | `NUMERIC(12,2)` money (integer sen in TS), an append-only obligation ledger, atomic RPCs with pair locks, overpayment and duplicate-submit protection, immutable finalised records, full activity log |
| Security | Optional two-step login (authenticator app), enforced by the database for people who turn it on; breached-password check at sign-up; RLS on every table, finance writes only through validated `SECURITY DEFINER` RPCs, household-scoped private storage with signed URLs, no service-role key anywhere |
| UX | Light and dark themes, a desktop sidebar, mobile bottom navigation, quick-add, loading / empty / error / confirmation states, offline read-only mode |

Security model and review: [docs/SECURITY.md](docs/SECURITY.md).

## Setup

Prerequisites: Node 20+ and a Supabase project (cloud, or local via `npx supabase start` with Docker).

```bash
npm install
cp .env.example .env.local            # set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY

# Database
npx supabase link --project-ref <ref>
npx supabase db push --linked         # applies supabase/migrations in order

npm run dev                           # http://localhost:5173
```

**Supabase dashboard settings (cloud projects):**

1. Authentication → Sign In / Providers → Email: **enable sign-ups**. Keep "Confirm email" on.
2. Authentication → URL Configuration: set the Site URL to your app URL. Add `https://<your-app>/**` (and `http://localhost:5173/**` for development) to the Redirect URLs, so confirmation, invite and reset links come back to the app.

**First use:** sign up → *Set up our house* → Housemates → *Invite housemate* → send the link. Your housemate opens it, creates their account with the invited email, and taps *Join*.

### Demo data (development only)

On a local or throwaway project, run in the SQL editor (or `psql`):

1. `supabase/seeds/demo_users.sql`: creates `aiman@` / `ben@` / `chloe@demo.homebase.test`, password `HomeBase-demo-2026`
2. `supabase/seeds/demo_data.sql`: creates their house with two rent months, four bills, four expenses, repayments, four chore rotations with some history, one-off chores, house events, notices, remarks, repairs and inventory

## Push notifications (optional)

In-app notifications work out of the box. To also deliver Web Push:

1. Run `node scripts/setup-push.mjs mailto:you@example.com` (confirm each step when the CLI asks). It generates the keys and a dispatch secret, sets the Edge Function secrets, stores the function URL and secret in Vault, and writes the public key to `.env.local`. No secret is printed.
2. Deploy the function: `npx supabase functions deploy send-push`.
3. Add the printed public key to Vercel as `VITE_VAPID_PUBLIC_KEY` and redeploy.

`pg_net` and `pg_cron` are enabled by migration `20261210000002`.

Each person turns push on per device under **Settings → Notifications**.

## Deploying to Vercel

1. Import the GitHub repo in Vercel (framework: Vite). `vercel.json` sets the build, SPA routing, caching and security headers.
2. Add the environment variables `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and, optionally, `VITE_VAPID_PUBLIC_KEY`.
3. In Supabase → Authentication → URL Configuration, set the Site URL to the Vercel domain and add `https://<domain>/**` to the Redirect URLs.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | Typecheck + production build (with service worker) |
| `npm test` | All tests (unit + integration) |
| `npm run test:unit` | Split engine and settlement unit tests |
| `npm run test:integration` | Applies every migration to in-process PostgreSQL (PGlite) and exercises the real RPCs with RLS on |
| `npm run typecheck` | TypeScript only |
| `npm run e2e:local` | End-to-end browser tests (Playwright) against a throwaway local Supabase: needs Docker with virtualisation enabled |
| `npm run e2e` | End-to-end tests against `E2E_SUPABASE_URL` / `E2E_SUPABASE_ANON_KEY` (refuses the live project) |

## Tests

* **Unit** (`src/lib/finance/__tests__`): equal / percentage / custom splits, rounding exactness over random inputs, percent parsing, settle-up suggestions.
* **Integration** (`tests/integration`), run against the real migrations:
  * **Splits:** equal, percentage and custom splits, plus SQL ↔ TypeScript parity over 150 random splits.
  * **Bills:** unpaid → paid obligations, paid-bill immutability, voids, idempotent bills.
  * **Repayments:** partial and multiple repayments, explicit allocation, overpayment and duplicate-settlement prevention, reversals, credit from voided items, net-off, debt simplification and undo.
  * **Balances:** reimbursements never counted as spending, member nets summing to zero.
  * **Rent:** contribution snapshots, settled only after both contributions and the landlord payment, direct-to-landlord offset.
  * **Membership:** invitation rules, owner-only actions.
  * **Chores:** rotation turn generation, idempotent sync, reassignment never moving the sequence, order edits and re-anchored schedules, members leaving, month-end dates, pause/resume without backlog, status rules, permissions.
  * **Rotation parity:** TypeScript turn projection matches what the database later generates (300 random schedules).
  * **Events & comments:** validation, creator/owner deletion, threaded replies, author-only edits, soft deletes.
  * **Notices, remarks & repairs:** read receipts, author/owner permissions, written resolutions, one-time conversion to chores and repairs, scheduling, cost validation, atomic and idempotent sharing of repair costs, locked costs once shared.
  * **Reports:** costs counted once (shares and upfront payments add up to the costs), repayments, net-offs, simplification, adjustments and reversals never change spending, voided costs drop out, shared repair costs appear once. Unit tests cover the period, category, contribution, repayment and chore aggregation.
  * **Inventory & documents:** ownership rules, warranty and expense-link validation, item-to-repair links, mark-as-gone, file removal limited to uploader or owner.
  * **Notifications:** who gets told what (never the actor, except scheduled rotation turns), comment threads, mutes, per-person privacy, push subscription rules, cleanup when a house is deleted.
  * **Security audit:** RLS everywhere, invoker views, nothing for signed-out visitors but the invite preview, pinned search paths, internal helpers not callable, direct writes only where intended, secrets unreadable. Runs with Supabase's default privileges mirrored.
  * **API embeds:** every PostgREST embed in the app is unambiguous against the real schema.
  * **End-to-end** (`e2e/`): sign-in redirects, dashboard, expense → debt → repayment → notification, chores with undo, notices with read receipts, isolation, phone navigation and no sideways overflow.
  * **Isolation:** households can't see each other's data (RLS), and direct table writes are blocked.
  * **Seed:** the demo seed loads.
