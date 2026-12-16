# 01 · Foundations

Everything else is built on these. Records: [0018](../decisions/0018-config-single-env-reader.md), [0019](../decisions/0019-embedded-postgres-for-tests.md), [0020](../decisions/0020-monorepo-tooling.md), [0022](../decisions/0022-neon-websocket-transport.md).

## One repository, many packages (monorepo)

| Technology | What it does here |
| --- | --- |
| **Node.js 26** | Runs all the code (worker, CLI, tests). |
| **TypeScript 6** | JavaScript with types. Mistakes like a missing field or a wrong step name are caught before the code runs. |
| **pnpm workspaces** | One repository holds several packages (`@sms/config`, `@sms/db`, …). Each lists what it depends on, and pnpm links them together. |
| **Turborepo** | Runs `build`, `typecheck` and `test` across all packages in the right order, and skips work whose inputs have not changed. |
| **ESLint + Prettier** | ESLint catches suspicious code; Prettier formats every file the same way. |

Splitting into packages keeps the rules clear: for example, *only* `@sms/db` writes SQL, and *only* `@sms/config` reads `.env`.

## Settings: `@sms/config`

- **`env.ts`** reads `process.env` once and checks it with **zod** (a library that validates data against a schema). A missing or malformed setting stops the program at start-up with a clear message, instead of failing halfway through a paid job.
- Settings come in groups (database, R2, KIE, OpenAI, Anthropic, email, alerts, worker). A group is only required when the code that needs it runs; a laptop with `FAKE_PROVIDERS=1` needs almost nothing.
- Blank values in `.env` count as "not set".
- **`constants.ts`** holds fixed values that are not secrets: polling intervals, retry counts, prices, QA weights and thresholds, credit costs per job type, upload limits.

`.env` holds secrets and is never committed. `.env.example` lists every variable with no values.

## The database: Postgres on Neon, through Drizzle

| Technology | What it does here |
| --- | --- |
| **PostgreSQL** | The one database. Jobs, steps, files, captions, credits, the queue: all in one place, so one transaction can change several of them at once. |
| **Neon** | Hosted Postgres. Separate *branches* for dev and staging, each a full copy with its own connection string. |
| **Drizzle ORM** | Describes the tables in TypeScript (`packages/db/src/schema.ts`) and builds typed queries. Column names are `snake_case` in the database and `camelCase` in code. |
| **drizzle-kit** | Compares the schema with the last snapshot and writes SQL migration files (`packages/db/migrations/`). Migrations run in order and are never edited after they ship. |
| **`pg`** and **`@neondatabase/serverless`** | The two ways to connect. `pg` talks plain TCP on port 5432. Some networks (including the dev laptop's) block that port, so `DATABASE_TRANSPORT=websocket` switches to Neon's driver, which sends the same protocol over a WebSocket on port 443. |

Postgres *enums* name the allowed values (job status, step kind, step status, review reason…), so a typo can't be stored.

## Tests get their own throwaway database

**embedded-postgres** downloads a real Postgres binary and starts it on the developer's machine when tests begin, runs the migrations, and deletes it at the end. Tests use real SQL with real locks, not a mock, and never touch Neon. On Windows, deleting the folder is retried a few times because the database may still hold files open.
