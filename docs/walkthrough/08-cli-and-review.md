# 08 · The command line and review

Until the store portal exists, jobs are run from the command line ([0015](../decisions/0015-worker-cli-first.md)). Code: `apps/worker/src/cli.ts`. See also "Running jobs" in the main [README](../../README.md).

## Commands

| Command | What it does |
| --- | --- |
| `pnpm job run --photo <file> --type photo\|video` | Starts a job for the "Demo Store" brand and follows it to the end, printing each step. Options: `--suit`, `--audience`, `--direct`, `--keep-veo-audio`, `--telegram` (send the result to the admin chat) or `--telegram-chat <id>`, `--verbose`. |
| `pnpm job watch <id>` | Follows a job that is already running. |
| `pnpm job status <id>` | Prints the job, every step with its cost, and the QA scores. |
| `pnpm job telegram <id>` | Sends a delivered job's files and captions to Telegram again. |
| `pnpm job approve <id>` | A job waiting for review continues as if the check had passed. |
| `pnpm job reject <id> --reason "…"` | Fails the job and refunds the credits. |
| `pnpm job replay <id> --from <step>` | Runs the job again from a chosen step. |
| `pnpm job music add\|list` | Manages the music library. |

`run` runs the worker inside the same process, so no separate `pnpm worker` is needed for a single job. When the job ends, its files are saved to `out/<job id>/` (git-ignored) so they can be opened straight away.

## Fake mode

With `FAKE_PROVIDERS=1` (the default in the laptop `.env`), the database and queue are real but KIE, the LLM, R2, email and Telegram are fakes. A full video job runs in seconds and costs nothing. Set `FAKE_PROVIDERS=0` for a real, paid run, and `LLM_PROVIDER=anthropic` to use Claude.

## Review

A job goes to `needs_review` with a reason when the platform shouldn't decide alone:

| Reason | Meaning |
| --- | --- |
| `qa_failed` | The last image or video still failed the fidelity check. |
| `judge_unavailable` | The AI judge couldn't answer. |
| `submit_unknown` | A crash happened while submitting a paid task; we don't know if KIE took it. |
| `content_policy` | A provider refused the request. |

The admin is alerted on Telegram, looks at the files, and runs `approve`, `reject` or `replay` (`resolveReview` in `runner.ts`). Approve is only allowed after a QA step; reject always refunds.
