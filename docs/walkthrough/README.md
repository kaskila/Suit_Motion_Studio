# Walkthrough: how the platform works

This folder explains, in plain language, what has been built so far, which technologies each part uses, and how the parts fit together. It is for the project owner and for anyone joining the project who wants to understand the system before reading code.

The [decision records](../decisions/README.md) say *why* each choice was made. This walkthrough says *how it works*, and links to the records where the reasons matter.

## Read in this order

| Page | What it covers |
| --- | --- |
| [00-overview.md](00-overview.md) | The big picture: what a job is and how it travels from photo to delivery |
| [01-foundations.md](01-foundations.md) | The monorepo, TypeScript, settings, the database and how tests get their own database |
| [02-credits.md](02-credits.md) | The credit ledger: holds, settle, refund, and how two jobs can't spend the same credits |
| [03-files-and-storage.md](03-files-and-storage.md) | Cloudflare R2, signed links, and why every provider output is copied |
| [04-providers.md](04-providers.md) | KIE (image and Veo video), OpenAI or Claude, email, Telegram, and the fakes used in tests |
| [05-step-runner.md](05-step-runner.md) | The engine that moves a job forward safely: steps, the submit protocol, polling, retries, the sweeper |
| [06-the-steps.md](06-the-steps.md) | Each of the nine steps: what it does, which technology it uses, how it can fail |
| [07-queue-and-worker.md](07-queue-and-worker.md) | pg-boss, the worker process, ffmpeg, the music library and the Docker image |
| [08-cli-and-review.md](08-cli-and-review.md) | The `pnpm job` command line, fake mode, and approve / reject / replay |
| [09-testing-and-ci.md](09-testing-and-ci.md) | How the code is tested and what GitHub checks on every push |
| [10-web-app.md](10-web-app.md) | The admin panel and store portal: Next.js, Better Auth, server actions, who sees what |

## Where the code lives

```
apps/web             the website: admin panel (/admin) and store portal (/app)
apps/worker          the program that runs jobs (and the `pnpm job` command line)
packages/config      settings and fixed values; the only code that reads .env
packages/db          tables, migrations and every database query
packages/prompts     the text of every AI prompt (version 1, copied into the database)
packages/providers   adapters for KIE, OpenAI, Claude, R2, Resend and Telegram, plus fakes
packages/pipeline    the step runner and the nine steps
packages/queue       the pg-boss job queue
```

## Status

Written on 2026-12-16. Phase 1 is nearly done, and the admin panel and store portal are built and run locally (see [04-build-plan.md](../04-build-plan.md)). They are not deployed yet.
