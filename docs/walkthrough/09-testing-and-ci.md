# 09 · Testing and CI

## Tests

| Technology | What it does here |
| --- | --- |
| **Vitest** | Runs the tests in every package (`pnpm test`). |
| **embedded-postgres** | A real, throwaway Postgres for each test run ([01-foundations](01-foundations.md)). |
| **Fakes** | Stand-ins for every provider ([04-providers](04-providers.md)). |
| **Recorded and synthetic fixtures** | Saved provider responses in `packages/providers/test/fixtures/`. `*.synthetic.json` were written from the provider's docs; `*.recorded.json` (to come) will be real responses with signed links removed. |

What the tests cover, by package:

- **config**: settings are validated; Claude needs no key on a laptop.
- **providers**: each adapter sends exactly the expected request and turns every kind of failure into the right `ProviderError` (for example, out of credit is never retried). HTTP is replaced by a scripted `fetch`.
- **db**: the ledger never goes negative, two jobs can't spend the same credits, brands can't read each other's data.
- **pipeline**: whole jobs run against fakes, including crashes at each point of the submit protocol, QA loops, review decisions and Telegram delivery.
- **queue**: delivery, one waiting message per job, pulling a message forward, delays.
- **worker**: ffmpeg merge, frames and thumbnails on real tiny clips (skipped if ffmpeg is missing), and the music library.

`pnpm typecheck`, `pnpm lint` and `pnpm format:check` run alongside.

## CI on GitHub

`.github/workflows/ci.yml` runs on every push and pull request:

1. installs pnpm, Node and ffmpeg;
2. type-checks, lints, checks formatting and runs every test;
3. builds the worker's Docker image and checks ffmpeg works inside it.

No secrets are needed: tests never call a real provider or Neon.
