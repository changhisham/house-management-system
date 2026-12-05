# HomeBase

**Shared-house management for owners and administrators.** Rooms, occupants, house bills with a validated allocation engine, payments with credits/refunds/reversals, expenses, calendar, tasks and chores, maintenance, inventory, documents, reports, notifications, roles and a full audit trail. Installable as a PWA on iPhone.

React 19 · TypeScript · Vite · Tailwind CSS v4 · shadcn/ui · Lucide · Supabase (PostgreSQL, Auth, Storage, Edge Functions) · Vercel

* **Architecture, ER diagram, routes, financial model:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
* **Production deployment:** [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)

## Highlights

* **Money done right.** `NUMERIC(12,2)` in Postgres, integer cents in TypeScript, exact BigInt proportional splits. Balances are derived from an append-only ledger, and every financial operation is a single locked, idempotent database transaction.
* **Allocation engine.** Equal, percentage or custom splits; daily proration by occupancy dates; owner/house remainder; templates; per-occupant contribution arrangements. Drafts can be edited; finalized allocations are immutable and corrected only through audited adjustments.
* **Security first.** Invite-only auth, five roles × 28 permissions, RLS on every table, server-side permission checks in every RPC, private storage with signed URLs, a CSP, and no secrets in the browser.
* **Audit everything.** Actor, timestamp, entity, action, before/after and reason for every change.
* **Works on a phone.** Responsive layout with a sidebar on desktop and a bottom nav on mobile, dark and light themes, offline-safe PWA.

## Local development

Prerequisites: Node 20+ (tested on Node 26), and a Supabase project (cloud, or local via `npx supabase start` with Docker).

```bash
npm install
cp .env.example .env.local        # fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY

# Database (cloud project)
npx supabase link --project-ref <ref>
npx supabase db push --linked     # applies supabase/migrations
# …or local stack
npx supabase start && npx supabase db reset

# First Owner: create a user in Supabase Auth, then in the SQL editor:
#   select public.bootstrap_owner('you@example.com');

# Optional demo data (NOT for production)
psql "<db-url>" -f supabase/seeds/demo_seed.sql

npm run dev                       # http://localhost:5173
```

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | Typecheck + production build (with service worker) |
| `npm run preview` | Serve the production build locally |
| `npm test` | All tests (unit + integration) |
| `npm run test:unit` | Finance library unit tests |
| `npm run test:integration` | Runs every migration on in-process PostgreSQL (PGlite) and exercises the workflows with RLS active |
| `npm run typecheck` | TypeScript only |
| `npm run pwa:assets` | Regenerate PWA icons from `public/logo.svg` |

## Tests

* **Unit** (`src/lib/finance/__tests__`): allocation (equal / weights / percentage / fixed, proration, vacancy policies, rounding exactness, owner remainder, validation), occupancy eligibility (inclusive dates, mid-period room moves), payment allocation (FIFO, caps, explicit credit), balances (adjustments, reversals, credit), money parsing.
* **Integration** (`tests/integration`): the real migrations run on PostgreSQL via PGlite, with RLS and grants enforced, as Owner / Finance / Maintenance / Viewer users. Covers occupancy overlap and capacity, allocation finalize validation and immutability, partial payments, idempotency, overpayment credit, refunds, reversals, adjustments, permission enforcement, recurring bill de-duplication, recurring tasks, reports that don't double-count, notification de-duplication, owner protections, and demo seed load/reset.

## Project structure

See [docs/ARCHITECTURE.md §2](docs/ARCHITECTURE.md#2-repository-layout).
