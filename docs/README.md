# Suit Motion Studio: Documentation

Suit Motion Studio turns one suit photo from a store into a model photo checked against the original, a 16-second vertical video and captions for five platforms. These docs are the plan for building it as a standalone platform that replaces the n8n workflow.

## Read in this order

| Doc | What it covers |
| --- | --- |
| [01-architecture.md](01-architecture.md) | Components, tech stack, repo layout, environments, secrets |
| [02-pipeline.md](02-pipeline.md) | Job steps, the state machine, safe retries, fidelity QA, merge, captions |
| [03-data-model.md](03-data-model.md) | Tables, enums, the credit ledger and how it stays consistent |
| [04-build-plan.md](04-build-plan.md) | Phases, tasks, exit criteria and go/no-go gates |
| [05-deployment.md](05-deployment.md) | Step by step: production Neon and R2, the web app on Vercel, the worker on Railway |
| [decisions/](decisions/README.md) | One record per decision and per feature built: what, why, how it works, how it was implemented. Plus open questions |
| [walkthrough/](walkthrough/README.md) | Plain-language tour of what is built: the technology behind each part and how a job flows through it |
| [06-v5-reference.md](06-v5-reference.md) | How each n8n V5 node maps to the platform, and known V5 bugs |

## Reference material

- [reference/original-platform-spec.md](reference/original-platform-spec.md): the product spec these docs build on (goals, users, pricing ideas, risks).
- [reference/n8n-workflow-v5.json](reference/n8n-workflow-v5.json): the working n8n workflow, kept as the behaviour reference. It holds credential IDs but no secret values.

## Where the plan differs from the original spec

1. **The video is checked too, not only the image.** Still frames from the final video are judged against the store's photo.
2. **No paid task is submitted twice.** A step is marked `submitting` before the provider call. KIE reports back by callback, with polling as a backup.
3. **Credits are locked per brand** while a hold is written, so two jobs at once cannot spend the same balance.
4. **Provider outputs are copied to our own storage** as soon as they exist, because provider links expire.
5. **One music track runs across the whole video.** Veo's own audio is replaced, so the sound does not jump where the two clips join.
6. **The AI label is added by code**, not left to the caption prompt.
7. **The worker comes first.** It runs as a command-line tool that replaces n8n for the admin before any portal is built.
