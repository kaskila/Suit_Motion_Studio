# 0032 · Suit photos upload straight from the browser to R2

- **Status:** Implemented
- **Date:** 2026-12-16
- **Phase:** 3, 4

## Context
Vercel functions accept request bodies up to about 4.5 MB. Suit photos from a phone are often bigger, and the limit is 15 MB (`UPLOAD.maxBytes`). When the photo is sent inside the job form, as it was in [0031](0031-web-app.md), a large photo fails on Vercel before our code runs.

## Decision
The browser uploads the photo straight to R2 through a signed upload link. It then starts the job with the file's key instead of the file. The server reads the file back, checks it and copies it under the job.

## Why
- A signed link is the standard way around the request size limit. The photo never passes through a Vercel function on the way in.
- Reading the file back on the server lets us keep every check in one place: size, the real image type from the file's first bytes, and who uploaded it. `startJob` stays the same.
- Turned down: Vercel Blob, because it is a second storage service. Turned down: shrinking photos in the browser, because QA needs the original detail.

## How it works
1. The job form calls the server action `requestUpload(type, size)`. It checks that someone is signed in, the type and the size. It returns a new key, `uploads/<user id>/<random>.<ext>`, and a link valid for 10 minutes.
2. The browser PUTs the file to the link with the same `Content-Type`. R2 refuses the upload if the type differs.
3. The form is sent with `photoKey` in place of the file.
4. `startJobFromForm` accepts only a key under the user's own `uploads/<user id>/` folder. It reads the file, checks the size, and reads the type from the bytes (JPEG, PNG or WebP). It then calls `startJob`, which stores the job's own copy. The upload is deleted afterwards, whether the start worked or not.
5. If a form is abandoned, its upload stays behind. An R2 lifecycle rule deletes everything under `uploads/` after 1 day.

The admin's job form works the same way: the key is under the admin's own folder.

In fake mode there is no R2. The link points to `PUT /api/uploads/<user id>/<file>`, a route that writes to the local fake-files folder. It answers 404 when real storage is in use.

The R2 bucket needs a CORS rule that allows `PUT` with a `Content-Type` header from the web app's address. See [../05-deployment.md](../05-deployment.md).

## How it was implemented
- `FileStore.signedUploadUrl(key, mime, ttl)`:
  - `packages/providers/src/r2.ts`: a presigned `PutObjectCommand`. `content-type` is in `signableHeaders`; without it, R2 accepted an upload of a different type (checked against the dev bucket: now 403).
  - `packages/providers/src/fake.ts`: a fake link.
- `packages/config/src/constants.ts`: `UPLOAD.prefix` and `UPLOAD.linkTtlSeconds`. The package also exports `@sms/config/constants`, so browser code imports the constants without the settings reader.
- `apps/web/src/server/uploads.ts`: key rules (`newUploadKey`, `isUploadKeyOf`), `sniffImage`, and the local upload path.
- `apps/web/src/server/actions/uploads.ts`: `requestUpload`.
- `apps/web/src/components/upload-photo.ts` and `ActionForm`'s `uploadPhoto` option: the browser side. Both job forms use it.
- `apps/web/src/app/api/uploads/[userId]/[file]/route.ts`: the fake-mode upload route.
- `apps/web/src/server/jobs.ts`: `readPhoto` takes the key, or a file sent in the form (small files and tests).
- Tests:
  - `apps/web/test/uploads.test.ts`: key ownership and type sniffing.
  - `apps/web/test/jobs.test.ts`:
    - a job started from an upload gets the photo, and the upload is removed;
    - another user's upload, a missing upload and a non-image are all refused.

## Revisit when
- We want upload progress bars or resumable uploads for slow mobile connections.
- Storage moves away from R2.
