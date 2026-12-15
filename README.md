# Suit Motion Studio

One suit photo in, a fidelity-checked model photo, a 16-second vertical video and five platform captions out.

- Plan and architecture: [docs/README.md](docs/README.md)
- Every decision and how each feature was built: [docs/decisions/](docs/decisions/README.md)

## Getting started

Needs Node 26 and pnpm 12. On Windows, run pnpm from PowerShell.

```bash
pnpm install
pnpm test        # starts a throwaway Postgres; nothing else to set up
pnpm typecheck
pnpm lint
```

## Layout

| Path              | What                                                                            |
| ----------------- | ------------------------------------------------------------------------------- |
| `packages/config` | Environment variables (the only reader of `process.env`) and pipeline constants |
| `packages/db`     | Drizzle schema, migrations, credit ledger, brand-scoped data access             |
| `apps/`           | `web` and `worker` arrive in Phases 1 and 3                                     |
| `docs/`           | Plan, architecture, decisions                                                   |

## Database changes

1. Edit `packages/db/src/schema.ts`.
2. `pnpm db:generate` writes a new SQL migration to `packages/db/migrations/`. Commit it.
3. `pnpm db:migrate` applies the migrations to `DATABASE_URL` (from the root `.env`).
4. `pnpm db:check` confirms the tables, the ledger triggers and the ledger balances.

If your network blocks port 5432, set `DATABASE_TRANSPORT=websocket` in `.env` (see [docs/decisions/0022](docs/decisions/0022-neon-websocket-transport.md)).
