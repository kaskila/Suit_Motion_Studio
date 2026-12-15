# 0022 · Neon over WebSockets on networks that block port 5432

- **Status:** Implemented
- **Date:** 2026-12-15
- **Phase:** 0

## Context
The first migration to the Neon `dev` branch timed out. A port test showed that the development network blocks outgoing port 5432 (Postgres) but allows 443. Company and public networks often do this.

## Decision
Add a `DATABASE_TRANSPORT` setting:
- `tcp` (default): the normal Postgres driver (`pg`) on port 5432. Used by servers, CI and tests.
- `websocket`: Neon's driver (`@neondatabase/serverless`) over port 443. Used only on a laptop whose network blocks 5432.

## Why
- WebSockets keep full Postgres sessions, so transactions and `SELECT … FOR UPDATE` (which the ledger depends on) work the same as over TCP. Neon's HTTP mode would not support them.
- It needs no change from IT and no VPN.
- Turned down: a phone hotspot every time (works, but tedious), and switching everything to WebSockets (TCP is faster and standard on servers).

## How it works
`createDb(url, { transport })` in `packages/db/src/client.ts` picks the driver. Both give the same Drizzle query builder, so no other code knows which one is in use. `loadEnv(['db'])` reads `DATABASE_TRANSPORT` and defaults to `tcp`.

## How it was implemented
- `packages/db/src/client.ts`: `DbTransport`, with the WebSocket branch using `drizzle-orm/neon-serverless`. Node 22+ has a built-in WebSocket, so no extra package is needed.
- `packages/config/src/env.ts`: `DATABASE_TRANSPORT` in the `db` group.
- `migrate-cli.ts` and the new `check-cli.ts` pass the transport through.
- `.env.example` documents it. The local `.env` on the dev laptop uses `websocket`.
- Checked: `pnpm db:migrate` then `pnpm db:check` against Neon `dev` over WebSockets: Postgres 18.7, 2 migrations, 15 tables, both ledger triggers, ledger check OK.

## Revisit when
Running on a network that allows 5432. Then switch `.env` back to `tcp`.
