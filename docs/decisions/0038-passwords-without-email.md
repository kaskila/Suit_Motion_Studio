# 0038 · Changing and resetting passwords without email

- **Status:** Implemented
- **Date:** 2026-12-18
- **Phase:** 3–4 (pages)

## Context
Production launched without email ([0033](0033-hosting-vercel-and-railway.md)): Resend is not set up, so the website uses `LogMailer`. `LogMailer` writes only the address and subject to the log. That left three gaps:
1. **Forgot password** said "a reset link is on its way", but no link was sent or kept anywhere. A store owner who forgot their password had no way back in.
2. A signed-in person could not **change** their password.
3. The admin could not **reset** an owner's password, only add another owner.

Real email needs a domain we own (about $10 a year), because Resend cannot send from the free `vercel.app` address. The owner chose to fix passwords without email for now.

## Decision
1. **Change your password while signed in.**
   - Clicking your email in the top bar opens `/app/password` (store) or `/admin/password` (admin).
   - The page asks for the current password and the new one twice, with at least 10 characters.
   - Better Auth's `changePassword` makes the change with `revokeOtherSessions`. Other devices are signed out; this one stays signed in.
2. **The admin resets a store owner's password.**
   - Each owner on a store's admin page has a **Reset password** button.
   - It makes a temporary password, shown once, in the same way as creating an owner. The admin gives it to the owner privately.
   - The owner's sessions end, and the reset is written to the audit log as `user.reset_password`. The log never holds the password or its hash.
   - Only owners can be reset this way. An admin changes their own password while signed in.
3. **Forgot password tells the truth.**
   - While email is off, the page says to contact Suit Motion Studio for a temporary password, then change it after signing in.
   - Once `RESEND_API_KEY` and `EMAIL_FROM` are both set, the page goes back to emailing reset links, with no code change (`emailEnabled()`).

## Why
- **Free and works today:** no domain or email service is needed.
- **Safe enough for a small pilot:**
  - the admin knows each store owner, so identity is checked in person or by phone;
  - the temporary password is shown only once, to the admin;
  - the reset signs the owner out everywhere, so a stolen session does not survive it.
- **Honest:** a page that promises an email that never comes is worse than one that says who to contact.

## How it was tested
- **Database** (`packages/db/test/admin.test.ts`):
  - a reset changes the owner's password hash, deletes their sessions and is audited, without the hash in the log;
  - an admin's password cannot be reset this way.
- **Web, through the real Better Auth setup** (`apps/web/test/password.test.ts`):
  - a wrong current password is refused;
  - after a change, the old password fails, the new one works, and a second device is signed out;
  - after an admin reset, the old session is gone and the temporary password signs in;
  - email counts as set up only when both settings are present.
- **Checks:** typecheck, lint, formatting and `next build` pass. The forgot-password page was checked in a screenshot.

## Revisit when
- **A domain is bought and Resend is set up.** Then add both settings on Vercel and Railway. Reset links, job emails and failure emails all start working.
- **Stores need a way to reach the studio from the page.** Then add a WhatsApp number or contact email to the forgot-password message.
