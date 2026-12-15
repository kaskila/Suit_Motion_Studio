# 0012 · Cloudflare R2 for files, copied in straight away

- **Status:** Accepted
- **Date:** 2026-12-15
- **Phase:** 1

## Decision
All files go in a private R2 bucket and are served through signed links. Provider outputs are copied into R2 as soon as a step succeeds.

## Why
No download fees, and provider links expire (open question O1).

## How it was implemented
Not implemented yet (Phase 1). Phase 0 defined the key layout in the `Asset.storageKey` column: `brands/{brandId}/jobs/{jobId}/{kind}-{n}.{ext}`.

### Accounts set up (2026-12-15)
- **Dev bucket:** `sms-dev`, location hint Western Europe (WEUR), which is close to Neon in Frankfurt. Public access is off: no r2.dev subdomain and no custom domain.
- **Dev token:** `sms-dev-worker`, an Account API token with **Object Read & Write** on `sms-dev` only. It cannot manage buckets or reach any other bucket.
- **Connection:** the S3 API at `https://{R2_ACCOUNT_ID}.r2.cloudflarestorage.com` with region `auto`, using `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`.
- **Check:** a throwaway script using `@aws-sdk/client-s3` wrote, read back and deleted a test object. A write to another bucket was refused with AccessDenied, which confirms the token's limits.
- **Later:** staging and production each get their own bucket and token, and those keys go only into the hosting dashboards, never into the laptop's `.env`.
