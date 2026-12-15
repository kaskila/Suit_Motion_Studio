# 0020 · Monorepo tooling

- **Status:** Implemented
- **Date:** 2026-12-15
- **Phase:** 0

## Decision

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 26 LTS (`.nvmrc`) | Installed with winget on the dev machine |
| pnpm | 12 | Workspaces: `apps/*`, `packages/*`. Installed with `npm i -g pnpm` because Node 25+ no longer ships corepack |
| Turborepo | 2 | Runs `typecheck` and `test` across packages |
| TypeScript | **6.0, pinned** | TypeScript 7 (the native rewrite) is out, but typescript-eslint 8 supports only `<6.1`. Upgrade when typescript-eslint supports 7 |
| ESLint | 10, flat config, typescript-eslint recommended | Blocks `process.env` outside config ([0018](0018-config-single-env-reader.md)) |
| Prettier | 3 | Code only. `docs/` is left as written |
| Vitest | 5 | |
| Drizzle ORM / drizzle-kit | 0.45 / 0.31 | `casing: 'snake_case'`: camelCase in code, snake_case in SQL |
| pg (node-postgres) | 8 | Works with Neon over TCP. Vercel can use Neon's pooled URL |
| @neondatabase/serverless | 1 | Only when `DATABASE_TRANSPORT=websocket` ([0022](0022-neon-websocket-transport.md)) |
| zod | 4 | |

## How it works
- **No build step for internal packages.** Each package's `exports` points at `src/index.ts`. Vitest, tsx (worker) and Next.js (`transpilePackages`) read TypeScript directly. Packages are named `@sms/*`.
- **Install scripts are blocked** except for packages listed under `allowBuilds` in `pnpm-workspace.yaml` (esbuild and the embedded Postgres binaries). That protects against supply-chain attacks hidden in install scripts.
- **Migrations:** change `packages/db/src/schema.ts`, run `pnpm db:generate`, commit the SQL in `packages/db/migrations/`. Hand-written SQL (triggers) goes in a migration made with `drizzle-kit generate --custom`. Apply with `pnpm db:migrate`, then confirm with `pnpm db:check`. Both read the root `.env`.
- **CI** (`.github/workflows/ci.yml`): install with the frozen lockfile → lint → format check → typecheck → test.

## How it was implemented
Root: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`), `eslint.config.js`, `.prettierrc.json`, `.editorconfig`, `.gitattributes` (LF line endings), `.nvmrc`, `.env.example`.

**Windows note:** the pnpm shim doesn't run from Git Bash on this machine. Use PowerShell for `pnpm` commands.
