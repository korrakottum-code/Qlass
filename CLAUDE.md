# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev        # start dev server (Vite, usually port 5173–5175)
npm run build      # production build → dist/
npm run preview    # serve the dist/ build locally
npm run lint       # ESLint check
```

`npm test` runs `node --test` over `test/` and `tests/` (unit tests for pure utils + text-regex guards over App.jsx/migrations). Run it before proposing changes.

## Architecture

**Qlass** is a clinic queue-management SPA for a Thai beauty clinic chain. Stack: React 19 + Vite + Supabase (Postgres + Realtime + Edge Functions).

### State management — everything lives in `App.jsx`

There is no router library and no global state manager. All master data (branches, procedures, rooms, promos, staff, queues, tickets) is fetched from Supabase on mount, held in `useState` at the top of `App.jsx`, and passed down as props to every page. Navigation is a `page` string in state (persisted to `localStorage`).

The pattern for every entity:
1. Load once on mount via `supabaseService.js`
2. CRUD actions defined in `App.jsx` as `useCallback` handlers
3. Handlers call `supabaseService.js`, then update local state optimistically
4. Pages receive data + handlers as props — they contain no data-fetching logic themselves

Queues additionally have a Supabase Realtime subscription (INSERT/UPDATE/DELETE on `queues` table) that keeps state in sync across devices. On save, state is also updated immediately (without waiting for Realtime) to avoid perceived lag.

### Time block system

All time scheduling uses **blocks** where **1 block = 5 minutes**, counted from midnight:
- Block 108 = 09:00, Block 132 = 11:00, Block 144 = 12:00, Block 240 = 20:00
- `blockToTime(block)` in `helpers.js` converts blocks to `HH:MM` strings
- `room.openBlock` / `room.closeBlock` define room hours
- `procedure.blocks` = duration in 5-min blocks

### DB ↔ JS naming

Supabase columns are `snake_case`; JS objects are `camelCase`. All mapping lives in `supabaseService.js`. When adding a new field, update both the DB migration AND the map in `supabaseService.js`.

### Role-based access

Defined in `src/utils/constants.js` → `ROLES`. Six roles: `ceo`, `superadmin`, `head_admin`, `admin`, `branch_manager`, `cashier`. Each role has an explicit `pages` array that controls sidebar visibility and navigation. Login is PIN-based (no Supabase Auth); the current user is stored in `localStorage` as `qlass_user` (PIN excluded).

Branch filtering is applied in `App.jsx` via `filterByUserBranch()`: admin-level roles see all branches; `branch_manager` and `cashier` only see their own branch. All "filtered" variants of queues/rooms/schedules are computed with `useMemo` and passed to pages.

### Hidden page: AI chat

`ai-chat` is not in the sidebar. It's accessible only via URL hash `#ai-chat`. Admin+ roles can access it when logged in; it's also publicly accessible (no login) at `/#ai-chat` for demo use.

### Key utility files

| File | Purpose |
|---|---|
| `src/utils/supabaseService.js` | All Supabase queries; exports `getAllX` aliases for backward-compat |
| `src/utils/supabaseClient.js` | Supabase client singleton (reads env vars) |
| `src/utils/constants.js` | ROLES, QUEUE_STATUSES, ROOM_TYPES, NAV_ITEMS, block constants |
| `src/utils/helpers.js` | `blockToTime`, `formatThaiDate`, `filterByUserBranch`, `calcCommission` |
| `src/utils/smartParser.js` | Natural-language booking text → structured fields; learns aliases from corrections |
| `src/utils/exportService.js` | CSV export with Thai character support (xlsx library) |
| `src/utils/queueHistoryPagination.js` | Pure keyset-pagination helpers (uuid ranges, partial-safe walk, count check) used by `fetchQueues` for the full-history load |
| `src/utils/queueRanges.js` | Pure date-range helpers (`findUncoveredRanges`, `mergeRanges`, `addDays`) backing on-demand queue loading in App.jsx |
| `src/manual/manualContent.js` | Thai user-manual content (pure data, no JSX) rendered by `pages/ManualPage.jsx` (menu `manual`, visible to every role). Sections carry a `pageId`; the page hides sections whose menu the current role cannot open |
| `src/manual/testContent.js` | แบบทดสอบก่อน/หลังเทรน 30 ข้อ (`QUIZ_META`, `QUIZ_QUESTIONS`) แสดงในแท็บที่สองของหน้าคู่มือ; `npm run manual:docs` สร้าง `docs/QUIZ_PRE_POST.md` |
| `scripts/exportManual.mjs` | `npm run manual:docs` regenerates `docs/USER_MANUAL.md` and `docs/QUIZ_PRE_POST.md` from the same two content files — edit the content, not the docs |
| `scripts/screenshot/` | Manual screenshots (`public/manual/*.jpg`, referenced by `img` blocks). `npm run manual:demo` starts Vite with an in-memory mock of `supabaseService`/`supabaseClient` (deterministic demo data, no network, demo PINs from the mock only); then `npm run manual:shots` drives the real UI with playwright-core + installed Chrome and rewrites every image. Re-run both after UI changes so pictures match the screen |

### Coupons (exception to "pages don't fetch")

The coupon feature (`pages/CouponPage.jsx`, menu `coupons`) deliberately does **not** keep its data in `App.jsx` state: there can be 100 000+ coupons, so the page queries the server per lookup / per page (list 50 rows, batches, stats aggregated in SQL). All coupon tables (`coupons`, `coupon_redemptions`, `coupon_counters`, `coupon_batches`) are closed to the browser key (RLS on, no policy, privileges revoked); every read/write goes through `staff-session` `coupon_*` actions, which check the role server-side and call `coupon_*_v1` SQL functions (service_role only). The page talks to the server only through `src/utils/couponApi.js` (the demo mode `npm run manual:demo` swaps it for `scripts/screenshot/mockCouponApi.js`). Codes are `POS category + "-" + 7-digit running number` (e.g. `D1-0000001`), one counter per category that only moves forward. The allowed categories live in the `coupon_categories` table (seeded from POS guide v6.2, 23 rows; managed in the page: add / rename / deactivate — a prefix is never renamed or deleted because issued codes and the POS use it). Roles: generate/cancel = superadmin, head_admin; redeem/lookup/list = + admin, branch_manager, cashier (branch roles are locked to their own branch and see customer phones masked); stats = superadmin, head_admin, admin.

### Transfer deposits — "ลูกค้าโอนแล้ว รอจองคิว" (same pattern as coupons)

`pages/DepositPage.jsx` (menu `deposits`) records customers who transferred money but have not booked yet (name, phone, branch, promo, amount, record date, **slip required**). Data lives in `transfer_deposits` + private storage bucket `deposit-slips`, both closed to the browser key; every read/write goes through `staff-session` `deposit_*` actions → `deposit_*_v1` SQL functions (service_role only), via `src/utils/depositApi.js` (demo: `scripts/screenshot/mockDepositApi.js`). `recorded_by` is set server-side from the session (commission). The "เลือกวันที่" button calls `startDepositBooking` in App.jsx: it prefills the normal booking form, and after a successful **new** queue save whose phone matches, `deposit_link` stores `queue_id` (server re-checks the phone). If linking fails the queue is kept and the deposit page shows "ลองผูกอีกครั้ง". Leaving the booking page drops the pending deposit and clears its prefilled form. Booking status follows reschedules (`deposit_current_queue`). Roles: record/list/book = superadmin, head_admin, admin, branch_manager, cashier (branch roles locked to own branch); cancel/refund (reason required, row kept, excluded from totals) = superadmin, head_admin, admin; per-recorder totals for everyone = superadmin, head_admin, ceo (others see only their own). Pure helpers in `src/utils/deposits.js`. Up to 5 slips per deposit (`MAX_DEPOSIT_SLIPS`): the first stays in `transfer_deposits.slip_path` (created with the record as before), extras live in `transfer_deposit_slips` and are added one at a time via `deposit_slip_add` (at record time right after create, or later from the slip viewer; adding a slip never changes the amount); `deposit_slip_urls` returns all of them, and the page falls back to the old single-slip `deposit_slip_url` if the server is older.

### Queue source — ช่องทาง + ชื่อเพจ ตอนลงคิว

Every **new** queue (all roles, all customer types, waiting queue included) must carry a contact channel, plus a page name when that channel has active pages; editing an old queue without it is never blocked. LINE is not per branch: it has two central accounts, "Class ธรรมดา" and "Class Go" (seeded with no branch). The system never pre-selects (the branch's own pages are only listed first). Rules, labels and column mapping: `src/utils/queueSource.js`; shared fields: `components/QueueSourceFields.jsx`. Stored on `queues.source_channel / source_page_id / source_page_name` (name snapshot, no FK). Enforcement is client-side only, on purpose: old tabs, the bot and reschedules must keep saving. The page list `queue_source_pages` is readable by the browser key and written only through `staff-session` `queue_source_page_save` (superadmin, head_admin; menu `queue-pages`; pages are deactivated, never deleted). Self-booked queues get `online` from a trigger. If the page list is empty or fails to load, the page is not required.

### Conflict detection

Before saving a queue, `App.jsx` fetches **fresh data from DB** (`fetchQueuesForRoomDate`) rather than trusting local state, to prevent race conditions when multiple devices book the same room simultaneously.

### Large table pagination

`fetchRoomSchedules` paginates in chunks of 1 000 rows via parallel OFFSET queries to work around Supabase's default row limit. Queues are **not** loaded in full on app open: the app opens once master data, queues from **yesterday onward** and room schedules from 8 days back have arrived (`fetchQueues({ sinceDate })`, date-indexed OFFSET pages + `id` tiebreaker + dedupe); `loadHistory` then fills queues back to 30 days (keyset, newest chunk first) and the older schedules in the background, and `App.jsx` tracks `loadedRanges`. All of these loads retry by themselves (`src/utils/retryLoad.js`) — never open the app with missing master data, never ask staff to press retry, and only log out on a real 401. `ensureQueueRange` waits for the background fill instead of fetching the same days twice. Pages that read older data (Commission, Export, CEO Dashboard, Summary, Capacity, or a date picker set to an old day) call the `onRangeNeeded(from, to)` prop; `ensureQueueRange` in App.jsx fetches only the uncovered gap via `fetchQueues({ sinceDate, untilDate })` and merges it (skipping ids deleted mid-load). Ranges above 70 000 rows (`LARGE_RANGE_ROWS`) do **not** use OFFSET: they walk keyset on `(date desc, id)` in 2-day segments, at most 8 requests in flight (`fetchAllByDateSegments` in `queueHistoryPagination.js`) — OFFSET + firing every page at once caused the anon 3 s statement timeouts (fixed for full history 18 Aug 2026, for date ranges 4 Nov 2026). Never reintroduce `Promise.all` over all pages for an unbounded range. Only the Export "Backup" button loads the whole table, on click, via keyset pagination (`src/utils/queueHistoryPagination.js`). Range helpers live in `src/utils/queueRanges.js`. A banner at the top of `.content` shows only while a range is loading or after one failed (with retry).

### Environment variables

Must be set in `.env` (or Vercel/Netlify dashboard):
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

Optional: `VITE_ENABLE_COUPONS` — the coupon menu/route/manual section are hidden unless this is `true` (set it only after the coupon migration is applied and `staff-session` with the `coupon_*` actions is deployed; needs a rebuild). The demo mode force-enables it.

Optional: `VITE_ENABLE_DEPOSITS` — the "ลูกค้าโอนแล้ว รอจองคิว" menu is hidden unless this is `true` (set it only after migration `20261123120000_transfer_deposits.sql` is applied and `staff-session` with the `deposit_*` actions is deployed; needs a rebuild). The demo mode force-enables it.

Optional: `VITE_ENABLE_QUEUE_SOURCE` — channel/page fields on the booking forms and the `queue-pages` menu. Set to `true` only **after** migration `20261229120000_queue_source_channel.sql` is applied and the matching `staff-session` is deployed: turning it on earlier makes every queue save fail (missing columns). Turning it off is the rollback; needs a rebuild. The demo mode force-enables it.

Optional: `VITE_QUEUE_REFRESH_SECONDS` — interval of the periodic queue delta refresh in `App.jsx` (safety net for Realtime events that arrive 1–2 min late; see `createPeriodicRefreshController` in `src/utils/realtimeCatchUp.js`). Default 30, minimum 15, `0` = off (kill switch; needs a redeploy).

Supabase Edge Function secrets (`supabase secrets set`):
- `QLASS_SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`)
- `QLASS_ALLOWED_ORIGIN` / `QLASS_ALLOWED_ORIGINS` — browser-called functions only
- `QLASS_EXTERNAL_API_KEY` — server-to-server key for `external-queue-stats`; must be ≥32 chars or the function fails closed

### Booking API (Saifa AI / "น้องคลาส" bot)

`supabase/functions/booking-api` lets an external chat bot check availability and book queues (`docs/BOOKING_API_REFERENCE.md`). It books as the bot staff account under the **same room rules as `create_queue_v1`** (room type, `room_procedures`, schedules, conflicts). SKUs come automatically from `promos`; branches appear in `GET /v1/branches` only once they have a row in `booking_api_branches` (2–6 uppercase letters, e.g. `KK`). That table is closed to the browser key, so the superadmin sets the code and the "accepting bookings" switch in the Branch modal, which writes through `staff-session` (`branch_create` / `branch_update` with `bookingApiCode` / `bookingApiActive`, read back with `branch_booking_list`).

### External read-only API

`supabase/functions/external-queue-stats` exposes **aggregated queue counts** to other systems (e.g. an executive dashboard) without granting database access. It authenticates with `QLASS_EXTERNAL_API_KEY` (separate from staff login), aggregates inside SQL via the `public.external_queue_stats` RPC, and returns **no customer data and no `price`** — only counts per branch and per day. Deploy with `--no-verify-jwt` because the function checks the API key itself. See [`docs/EXTERNAL_QUEUE_STATS_API.md`](./docs/EXTERNAL_QUEUE_STATS_API.md).
