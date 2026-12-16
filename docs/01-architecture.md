# 01 · Architecture

## Summary

There are two programs and one database. The **web app** handles people: the portal, the admin panel and incoming webhooks. The **worker** handles the slow generation work. They never call each other. They share Postgres, and the job queue lives inside Postgres too.

```mermaid
flowchart LR
  subgraph People
    S[Store owner]
    A[Admin]
  end

  subgraph Vercel["Web app (Next.js on Vercel)"]
    P[Portal]
    AD[Admin panel]
    WH["Webhooks: /api/webhooks/kie, /api/webhooks/payments"]
  end

  subgraph DB["Neon Postgres"]
    T[(App tables)]
    Q[(pg-boss queue)]
  end

  subgraph Worker["Worker (Node container with ffmpeg)"]
    R[Step runner]
    FF[ffmpeg: frames, merge, audio]
  end

  R2[(Cloudflare R2: private files)]
  KIE[KIE: image + Veo]
  OAI[OpenAI: vision + text]
  MAIL[Resend: email]
  TG[Telegram: admin alerts]
  PAY[Flutterwave: later]

  S --> P
  A --> AD
  P --> T
  P --> Q
  AD --> T
  AD --> Q
  WH --> T
  WH --> Q
  KIE -. callback .-> WH
  PAY -. webhook .-> WH
  Q --> R
  R --> T
  R --> KIE
  R --> OAI
  R --> R2
  R --> FF
  R --> MAIL
  R --> TG
  P -->|signed links| R2
```

### Who does what

| Component | Responsibility | Never does |
| --- | --- | --- |
| Web app | Sign-in, brand kit, new jobs (writes the Job row and enqueues it), live status, results, admin actions, receiving KIE callbacks and payment webhooks | Call a generation provider, run ffmpeg, wait on anything slow |
| Worker | Runs pipeline steps, calls providers, copies outputs to R2, runs ffmpeg, settles or refunds credits, sends emails and alerts | Serve HTTP to users |
| Postgres | The truth about jobs, steps, assets, credits and payments, plus the queue | — |
| R2 | Source photos and every output, private, served through short-lived signed links | Public buckets |

Requests that change state go through Postgres, so either program can restart without losing anything.

## Tech stack

| Layer | Choice | Reason |
| --- | --- | --- |
| Language | TypeScript everywhere | One language for web, worker and shared packages |
| Repo | pnpm workspaces + Turborepo | Shared packages without publishing them |
| Web | Next.js (App Router) on Vercel | Portal and admin in one app, easy hosting |
| Auth | Better Auth (email and password, reset) | Self-hosted, stores users in our own Postgres |
| Database | Neon Postgres, Drizzle ORM | Point-in-time recovery, branches for dev. Drizzle keeps raw SQL easy for locks and the ledger |
| Queue | pg-boss | Lives in the same Postgres. No extra vendor. Supports delayed jobs for polling |
| Worker host | Railway container with ffmpeg ([0033](decisions/0033-hosting-vercel-and-railway.md)) | Long-running work and ffmpeg rule out serverless |
| Storage | Cloudflare R2 (S3 API) | No download fees, and stores download videos a lot |
| Email | Resend | Simple API, good deliverability |
| Validation | zod | Checks every provider response and every LLM JSON output |
| Errors and logs | Sentry + structured JSON logs (pino) with `jobId` on every line | Lets you trace one job end to end |
| Admin alerts | Telegram bot | Already used in V5 |
| Payments | Manual credits for the pilot, Flutterwave later | See [0016](decisions/0016-manual-credits-for-pilot.md) |

## Repo layout

```
suit-motion-studio/
├─ apps/
│  ├─ web/                  Next.js: portal (/app), admin (/admin), API routes
│  │  └─ app/api/webhooks/  kie/route.ts, payments/route.ts
│  └─ worker/               pg-boss consumers, step runner, CLI (pnpm job ...)
├─ packages/
│  ├─ db/                   Drizzle schema, migrations, brand-scoped data access, ledger functions
│  ├─ providers/            Adapters: kie/, openai/, r2/, resend/, telegram/ behind interfaces
│  ├─ pipeline/             Step handlers, state machine, retry policy, QA scoring
│  ├─ prompts/              Seed prompt templates (copied into PromptVersion on first deploy)
│  └─ config/               Env parsing with zod, shared constants (limits, weights)
├─ docs/
└─ test/fixtures/suits/     Calibration set: original photos + human verdicts
```

### Package rules

- `pipeline` depends on the interfaces in `providers`, never on a vendor SDK directly.
- Only `db` writes SQL. Every query that touches brand data goes through `forBrand(brandId)`, which adds the `brandId` filter. Admin code uses a separate `asAdmin()` entry point that is logged.
- `config` is the only place that reads `process.env`.

## Provider interfaces

```ts
type TaskRef = { provider: 'kie'; taskId: string };
type TaskStatus =
  | { state: 'pending' }
  | { state: 'succeeded'; urls: string[] }
  | { state: 'failed'; retryable: boolean; message: string };

interface ImageGenerator {
  generate(i: { prompt: string; referenceUrl: string; aspect: '9:16'; callbackUrl: string }): Promise<TaskRef>;
  poll(t: TaskRef): Promise<TaskStatus>;
}
interface VideoGenerator {
  start(i: { prompt: string; imageUrl: string; aspect: '9:16'; callbackUrl: string }): Promise<TaskRef>;
  extend(i: { taskId: string; prompt: string; callbackUrl: string }): Promise<TaskRef>; // returns only the new 8 s
  poll(t: TaskRef): Promise<TaskStatus>;
}
interface VisionJudge {
  compare(i: { referenceUrl: string; candidateUrl: string; suitSpec: SuitSpec }): Promise<AspectScores>;
}
interface TextGenerator {
  complete(i: { system: string; user: string; json?: ZodSchema }): Promise<string>;
}
interface FileStore {
  putFromUrl(key: string, url: string): Promise<StoredFile>;   // copies a provider output into R2
  put(key: string, body: Buffer, mime: string): Promise<StoredFile>;
  signedUrl(key: string, ttlSeconds: number): Promise<string>;
}
```

Provider request bodies are always built as objects and sent with `JSON.stringify`, never assembled from strings.

## Environments

| Environment | Database | Storage | Providers |
| --- | --- | --- | --- |
| local | Neon dev branch (or local Postgres) | R2 dev bucket | Real providers, or `FAKE_PROVIDERS=1` for instant fake results |
| staging | Neon staging branch | R2 staging bucket | Real providers with a small spend limit |
| production | Neon main | R2 prod bucket | Real |

`FAKE_PROVIDERS` matters: it lets the whole pipeline, UI and credit logic be tested without spending money.

## Secrets

All values come from environment variables, parsed by `packages/config`. Nothing goes in code, logs or exported files. Rotate every key that V4 stored inline.

```
DATABASE_URL
BETTER_AUTH_SECRET
KIE_API_KEY
KIE_CALLBACK_BASE_URL        e.g. https://app.example.com/api/webhooks/kie
OPENAI_API_KEY
R2_ACCOUNT_ID  R2_ACCESS_KEY_ID  R2_SECRET_ACCESS_KEY  R2_BUCKET
RESEND_API_KEY
TELEGRAM_BOT_TOKEN  TELEGRAM_ADMIN_CHAT_ID
SENTRY_DSN
FLUTTERWAVE_SECRET_KEY  FLUTTERWAVE_WEBHOOK_HASH   (later)
```

## Security essentials

- **Tenant isolation:** `forBrand()` everywhere, plus tests that try to read another brand's job, asset and ledger and must fail.
- **Files:** private R2 bucket. Uploads are checked for type (JPEG, PNG, WebP) and size (≤ 15 MB). Signed links expire in 15 minutes for viewing and 24 hours for links given to KIE.
- **KIE callbacks:** each step has a random `callbackToken` in the URL. The callback is accepted only if the token matches a step that is waiting, and the result is confirmed by polling KIE once before it is trusted.
- **Payment webhooks:** the signature is verified, the transaction is confirmed with the gateway, and `providerRef` is unique.
- **Abuse limits:** rate limits on sign-up, upload and job creation, plus a daily job cap per brand.
- **Audit log:** every admin action is written to `AuditLog`.
