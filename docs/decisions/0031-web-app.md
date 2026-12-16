# 0031 · The web app: Next.js 16, Better Auth, and one code path for admin and store

- **Status:** Implemented (local; not deployed yet)
- **Date:** 2026-12-16
- **Phase:** 3, 4

## Context
Phase 3 needs an admin panel and Phase 4 a store portal ([04-build-plan.md](../04-build-plan.md)). [01-architecture.md](../01-architecture.md) already chose Next.js on Vercel and Better Auth with users in our own Postgres ([0021](0021-better-auth-tables.md)).

## Decision
One Next.js app, `apps/web`, with three parts:
- `/admin` for platform admins,
- `/app` for store owners,
- `/api` for sign-in, files and the KIE callback.

Pages are server components that read through `forBrand` / `asAdmin` ([0017](0017-tenant-isolation.md)). Every change goes through a server action that checks the user first. Starting, reviewing and calling back jobs reuse the pipeline's own functions (`startJob`, `resolveReview`, `handleKieCallback`).

## Why
- One app, one deploy, one sign-in for both kinds of user.
- Server components and server actions keep database access and secrets on the server. Nothing is exposed as a public API except sign-in, files and the KIE webhook.
- Reusing the pipeline functions means the CLI, the admin panel and the portal start and decide jobs in exactly the same way.
- Turned down: a separate admin app (two deploys, two sign-ins); a client-side app with an API (more surface to secure).

## How it works

**Versions:** Next.js 16.5 (Turbopack, App Router), React 19.3, Better Auth 1.7, Tailwind CSS 4.3.

**Sign-in.**
- Email and password, with password reset by email.
- Sessions are stored in Postgres and the cookie is set by Better Auth's `nextCookies` plugin.
- **Store sign-up creates the store:** the sign-up form sends `storeName`, and a `databaseHooks.user.create.before` hook creates the brand and makes the user its owner. A sign-up without a store name is refused, so every owner has a brand (the database also checks this).
- `role` and `brandId` are `input: false`: a sign-up request cannot make itself an admin.
- **Admins** are made with `pnpm --filter @sms/web create-admin --email … --name …`, which prints a generated password once.
- **Owner accounts made by the admin** (for pilot stores) get a temporary password, shown once to the admin.
- Every page reads the user's role and brand from our `user` table, not from the cookie.

**Who sees what.**
- `/admin/*` requires `role = admin`. `/app/*` requires an owner and sends admins to `/admin`.
- Files are served by `/api/assets/[id]`, which checks the brand (owners) or the role (admins). It then redirects to a 15-minute signed R2 link; nothing is streamed through the app.
- A job waiting for review shows as "in progress" to the store.

**Admin panel.**
- Dashboard: 24-hour and 7-day counts, pass rate, cost, cost per delivered job.
- Review queue.
- Job inspector: every step and attempt with cost, provider task ID, QA scores and mismatches; all files; captions.
- Decisions on a job: approve, run again from a step, or reject and refund.
- Stores: create, add an owner, add or correct credits with a note, suspend, daily cap, auto-deliver flagged jobs.
- New job on a store's behalf, with admin-only options (keep Veo audio, send to the admin Telegram chat).
- Audit log. Every admin change is written to `audit_log`: brand and credit changes inside the same transaction, review decisions straight after them.

**Store portal.**
- Jobs list.
- New job: upload, photo or video, suit type, man or woman, ready model photo.
- Job page with live progress in plain words, refreshing every 5 s.
- Results: photo and video previews and captions with copy buttons.
- Store details: name, WhatsApp, locations, colours, usual model.
- Credits: balance and history.

**Look and theme.**
- White background, Tailwind's `stone` greys.
- On phones, the top bar's links fold into a menu behind a button (`components/nav-bar.tsx`); from the `md` width up they sit in one row. The current page is marked.
- A Light / Dark / System switch sits in the top bar (in the phone menu on small screens) and on the sign-in pages. The choice is kept in the browser (`localStorage`). A small script in `<head>` (`components/theme-script.ts`) sets `class="dark"` before the page paints, so a dark page never flashes white.
- Dark mode mirrors each colour scale in `globals.css` (50 ↔ 950, 100 ↔ 900, …) and turns `white` into the dark surface. Pages need no `dark:` classes: when a new colour family is used, add its mirrored scale there.

**Settings.**
- The web app reads the same root `.env` as the worker. `apps/web/scripts/next.mjs` loads it with `process.loadEnvFile` and then runs the Next CLI, because Next rejects `--env-file` in the options it passes to its child processes.
- New setting `BETTER_AUTH_URL` (default `http://localhost:3000`). `BETTER_AUTH_SECRET` was already in the `auth` group.
- `next build` needs no settings: every signed-in page reads the request first, so it is rendered per request and nothing touches the database at build time.

**Fake mode.**
- With `FAKE_PROVIDERS=1`, the web app and a separate worker share files through `DiskFakeFileStore` in `.data/fake-files/` (git-ignored).
- Files of real jobs, which live in R2, cannot be shown in fake mode.

## How it was implemented
- **`apps/web/src/server/`:**
  - `services.ts`: database, the queue (pg-boss with `supervise: false`, started on first use), files, mail, alerts, and `pipelineDeps()`, whose worker-only parts throw if called.
  - `auth.ts`, `session.ts` (`currentUser`, `requireAdmin`, `requireOwner`), `jobs.ts` (`startJobFromForm`, `loadJob`).
  - `actions/auth.ts`, `actions/store.ts`, `actions/admin.ts`.
  - `create-admin-cli.ts`.
- **`apps/web/src/app/`:** `(auth)/` sign-in, sign-up, forgot and reset password; `admin/`; `app/`; `api/auth/[...all]`, `api/assets/[id]`, `api/webhooks/kie/[token]`.
- **`packages/db`:**
  - `accounts.ts`: `createCredentialUser` writes the `user` row and a `credential` account the way Better Auth does, with the hash from `better-auth/crypto`.
  - New admin functions: `users.createOwner`, `users.ofBrand`, `brands.list/get/setAutoDeliverFlagged`, `jobs.list`, `audit`, `auditLog`, and `platformStats`.
  - `migrate` is no longer exported from the package index, because Turbopack tried to bundle the SQL folder.
- **`packages/providers`:** `DiskFakeFileStore` and `fakeKeyFromUrl`.
- **Tests:**
  - `packages/db/test/admin.test.ts` (7);
  - `packages/providers/test/disk-fake.test.ts` (3);
  - `apps/web/test/jobs.test.ts` (5): a job from the form holds credits, stores the photo and is queued; a store's form cannot set admin options; plain-language errors; a store sees only its own jobs.
- **Checked by hand on Neon dev:**
  - Signed-out redirects; sign-up with and without a store name.
  - Every portal and admin page loads for the right role; an owner is sent away from `/admin`; an admin is sent away from `/app`.
  - A job started through the web code was run by a separate worker in fake mode.

## Known limits (to do before deploying)
- **Uploads on Vercel:** Vercel functions accept request bodies up to about 4.5 MB, but suit photos may be 15 MB. Before deploying, change uploads to go straight from the browser to R2 with a signed upload link. Locally, server actions accept 16 MB.
- **Email verification is off** until Resend is set up (`requireEmailVerification: false`).
- **Downloads** open the file in a new tab; there is no "save as" filename yet.
- Not built yet from Phase 3: alerts for a stalled queue and a low KIE balance, the daily-cost report, deploying (Vercel, Fly or Railway, production Neon and R2), and Sentry.
- Not built yet from Phase 4: the estimated wait, a WhatsApp share link, the job-failed email with refund, and rate limits beyond Better Auth's own.

## Revisit when
Before the first deploy (uploads, email verification), and when payments arrive (Phase 5).
