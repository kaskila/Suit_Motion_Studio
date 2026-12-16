# 03 · Files and storage

Code: `packages/providers/src/r2.ts`, `copyOutput` in `packages/pipeline/src/steps/tasks.ts`. Record: [0012](../decisions/0012-r2-storage.md).

## Cloudflare R2

**R2** is Cloudflare's file storage. It speaks the same API as Amazon S3, so the code uses the official **AWS SDK** (`@aws-sdk/client-s3`) pointed at `https://<account>.r2.cloudflarestorage.com`. R2 charges nothing for downloads, which suits a product that serves videos.

The bucket is **private**. Nobody can open a file by guessing its address.

## Signed links

To let someone (or something) read a file, the code makes a **signed URL**: a normal link with a signature and an expiry time in its query string. Two lifetimes are used:

| Use | Lifetime |
| --- | --- |
| Showing a file to a person | 15 minutes |
| Giving a file to an AI provider (KIE, OpenAI, Claude) | 24 hours, because a provider task can sit in a queue |

Signed links are secrets while they are valid, so logs and saved test fixtures remove the `X-Amz-*` part.

## Every provider output is copied at once

KIE returns its images and videos as links on its own servers, and those links expire. As soon as a task succeeds, `copyOutput` downloads the file and stores it in R2 under the job's folder. The `asset` row records the R2 key; the provider's link is kept only without its query string, for reference.

The copy is **safe to repeat**: the asset is written with an upsert, so a retry after a crash doesn't create a duplicate.

## The `FileStore` interface

The pipeline never calls R2 directly. It calls a small `FileStore` interface (`put`, `putFromUrl`, `get`, `signedUrl`, `delete`). In tests and fake mode, `FakeFileStore` keeps files in memory instead.
