# HomeBase

**The shared-house app for housemates who rent together.** Track rent contributions and the landlord payment, split utility bills and shared purchases, see who owes whom in real time, and settle up whenever you like. Share the chores fairly with rotations, and keep the house calendar in one place. Installable on iPhone as a PWA.

Everyone is a tenant. There's no landlord portal and no property management. HomeBase runs your own household.

React 19 · TypeScript · Vite · Tailwind CSS v4 · shadcn/ui · Lucide · Recharts · React Hook Form + Zod · Supabase (PostgreSQL, Auth, Storage) · Vercel

* **Architecture, screens, ER diagram, schema, financial model, roadmap:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

## What's built (Phases 1–4)

| Area | Highlights |
|---|---|
| Accounts & house | Email sign-up and sign-in, password reset, create a house, invite housemates with a private one-time link (WhatsApp / email), owner-only membership management, ownership transfer, leave or delete the house |
| Rent | Per-member contributions snapshotted each month, a rent collector, partial and multiple contributions, landlord payments recorded separately, direct-to-landlord payments auto-offset. A month is **settled** only when the shares are in *and* the landlord is paid |
| Bills & utilities | TNB, water, internet, sewerage… Equal / percentage / custom splits with a live preview. Shares become debts only when someone pays the provider. Bill and receipt attachments |
| Shared expenses | Groceries, cleaning, drinking water, equipment, repairs… Payer, category, receipts, splits |
| Balances & settle up | Your balance, everyone's net, who owes whom, a line-by-line explanation of every balance, repayments allocated oldest-first or to chosen items, net-off of mutual debts, optional fewest-transfers suggestions with reversible **Simplify debts**, voids, reversals, adjustments |
| Chores | One-off chores and repeating **rotations** (daily / weekly / monthly, every *n*) that take turns in a set order. Board grouped by overdue / today / this week, one-tap done with undo, start, skip, cancel, reopen, reassign, priorities, photos, comments, per-chore history and a completion history with a 30-day per-person summary. Covering someone’s turn never changes whose turn is next, and a housemate leaving is removed from rotations without shifting the order |
| Calendar & reminders | Month grid and upcoming list of bills, rent, chores, planned rotation turns and house events (repeating, all-day, reminders), filters, event pages with comments. In-app reminders bell and dashboard panel driven by house settings. **Add to my calendar** exports an .ics file with alarms for phone calendars |
| Notice board | Notices with pins, an **important** flag and per-person read receipts (“Seen by 2 of 3”), unread badges, comments and attachments |
| Remarks | Feedback, complaints, suggestions and questions with a discussion thread, a written resolution, dismiss/reopen, and one-click conversion into a chore or a repair |
| Maintenance | Repair requests with photos, quotes and invoices. Tracks who pays (landlord or house), who’s following it up, contractor with click-to-call, visit time (on the calendar and in reminders), estimated and actual cost, and status from reported to fixed. A house-paid repair can be **shared as an expense** in one atomic step |
| Integrity | `NUMERIC(12,2)` money (integer sen in TS), an append-only obligation ledger, atomic RPCs with pair locks, overpayment and duplicate-submit protection, immutable finalised records, full activity log |
| Security | RLS on every table, finance writes only through validated `SECURITY DEFINER` RPCs, household-scoped private storage with signed URLs, no service-role key anywhere |
| UX | Light and dark themes, a desktop sidebar, mobile bottom navigation, quick-add, loading / empty / error / confirmation states, offline read-only mode |

Later phases (inventory, documents, reports, push notifications) are planned in the roadmap.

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
2. `supabase/seeds/demo_data.sql`: creates their house with two rent months, four bills, four expenses, repayments, four chore rotations with some history, one-off chores, house events, notices, remarks and repairs

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | Typecheck + production build (with service worker) |
| `npm test` | All tests (unit + integration) |
| `npm run test:unit` | Split engine and settlement unit tests |
| `npm run test:integration` | Applies every migration to in-process PostgreSQL (PGlite) and exercises the real RPCs with RLS on |
| `npm run typecheck` | TypeScript only |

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
  * **Isolation:** households can't see each other's data (RLS), and direct table writes are blocked.
  * **Seed:** the demo seed loads.
