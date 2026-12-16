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

| Path                 | What                                                                                |
| -------------------- | ----------------------------------------------------------------------------------- |
| `packages/config`    | Environment variables (the only reader of `process.env`) and pipeline constants     |
| `packages/db`        | Drizzle schema, migrations, credit ledger, brand-scoped data access                 |
| `packages/providers` | KIE, OpenAI, Claude, R2, Resend and Telegram adapters, plus fakes                   |
| `packages/prompts`   | Seed prompt templates (V5 prompts plus suit analysis and the judge)                 |
| `packages/pipeline`  | Step runner, the nine steps, QA scoring, captions, review decisions                 |
| `packages/queue`     | The pg-boss job queue                                                               |
| `apps/worker`        | The worker process, real ffmpeg, the music library and the `pnpm job` CLI           |
| `apps/web`           | Next.js: admin panel (`/admin`), store portal (`/app`), sign-in, files, KIE webhook |
| `docs/`              | Plan, architecture, decisions                                                       |

## Running jobs

Needs ffmpeg on PATH for real runs (`winget install Gyan.FFmpeg` on Windows) and a filled-in `.env`.

```bash
pnpm job run --photo ./suit.jpg --type video   # start a job and follow it; files land in out/<jobId>/
pnpm job status <jobId>
pnpm job telegram <jobId>                      # send a finished job to Telegram (or add --telegram to job run)
pnpm job approve <jobId>                       # or: reject <jobId> --reason "...", replay <jobId> --from image
pnpm worker                                    # the long-running worker
```

The language model is OpenAI by default; set `LLM_PROVIDER=anthropic` to use Claude ([0027](docs/decisions/0027-openai-or-claude.md)). With `FAKE_PROVIDERS=1`, nothing paid is called: a fake video job runs through the real database and queue in about 30 s. See [docs/decisions/0025](docs/decisions/0025-worker-queue-cli.md).

## The web app (admin panel and store portal)

```bash
pnpm --filter @sms/web create-admin --email you@example.com --name "Your Name"   # once; prints a password
pnpm web                                      # http://localhost:3000 (run pnpm worker too, so jobs move)
```

Store owners sign up at `/sign-up` (this creates their store) and use `/app`; admins use `/admin`. Both read the root `.env`. See [docs/decisions/0031](docs/decisions/0031-web-app.md).

## Database changes

1. Edit `packages/db/src/schema.ts`.
2. `pnpm db:generate` writes a new SQL migration to `packages/db/migrations/`. Commit it.
3. `pnpm db:migrate` applies the migrations to `DATABASE_URL` (from the root `.env`).
4. `pnpm db:check` confirms the tables, the ledger triggers and the ledger balances.

If your network blocks port 5432, set `DATABASE_TRANSPORT=websocket` in `.env` (see [docs/decisions/0022](docs/decisions/0022-neon-websocket-transport.md)).
