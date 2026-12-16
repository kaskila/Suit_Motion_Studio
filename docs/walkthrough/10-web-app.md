# 10 · The web app: admin panel and store portal

Code: `apps/web/`. Records: [0021](../decisions/0021-better-auth-tables.md), [0030](../decisions/0030-ui-before-calibration.md), [0031](../decisions/0031-web-app.md).

## Technologies

| Technology | What it does here |
| --- | --- |
| **Next.js 16** (App Router, Turbopack) | The web framework. Each folder under `src/app/` is a page. Pages run on the server and send finished HTML to the browser. |
| **React 19** | Builds the pages. A few small parts run in the browser ("client components"): forms that show errors, the copy button, the 5-second refresh. |
| **Server actions** | Functions that run on the server when a form is sent: sign in, start a job, add credits. Each one checks who is asking before doing anything. |
| **Better Auth** | Sign-in with email and password, password reset, and sessions stored in our own Postgres. |
| **Tailwind CSS 4** | Styling with small utility classes written straight on the elements. |

## Two areas, one app

| Address | Who | What |
| --- | --- | --- |
| `/sign-in`, `/sign-up`, `/forgot-password` | Anyone | Sign-up asks for the **store's name** and creates the store at the same moment. |
| `/app` | Store owners | Jobs, new job, live progress, results and captions, store details, credits. |
| `/admin` | Admins | Dashboard, review queue, job inspector with decisions, stores and credits, new job for a store, audit log. |
| `/api/assets/<id>` | Signed in | Serves a file after checking the person may see it. |
| `/api/webhooks/kie/<token>` | KIE | Tells a waiting job that KIE has finished. |

## How a request is checked

1. Better Auth reads the session cookie.
2. `currentUser()` loads the user from **our** `user` table: role and store come from the database, never from the browser.
3. `requireAdmin()` or `requireOwner()` sends people who don't belong to the right area.
4. Store pages read through `forBrand(...)`, so a store can only ever see its own jobs and files. Admin changes go through `asAdmin(...)`, which writes the audit log.

## Starting a job from the web

The new-job form is sent to a server action, which:
1. checks the photo (type, size) and the choices;
2. calls the pipeline's own `startJob`, the same one the CLI uses. That function holds the credits, stores the photo and puts the job on the queue;
3. sends the browser to the job's page.

The web app never calls KIE or the AI itself. The **worker** picks the job up from the queue. The job page refreshes every 5 seconds and shows each step in plain words ("Making the model photo", "Checking the video"…).

## Files are never public

Every image or video on a page points to `/api/assets/<id>`. That route checks the person may see the file, then sends the browser to a signed R2 link that expires in 15 minutes.

## Running it

```bash
pnpm --filter @sms/web create-admin --email you@example.com --name "Your Name"   # once
pnpm web       # the site, on http://localhost:3000
pnpm worker    # the worker, so jobs move
```

With `FAKE_PROVIDERS=1`, the two programs share files through the `.data/fake-files/` folder instead of R2.
