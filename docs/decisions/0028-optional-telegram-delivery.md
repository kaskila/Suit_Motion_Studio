# 0028 · Optional Telegram delivery, chosen per job

- **Status:** Implemented
- **Date:** 2026-12-16
- **Phase:** 1

## Context
Finished work reaches the store by email, with 24-hour links. Store owners in Zambia use their phones more than email, and want the photo or video where they can post it quickly. Not every store wants that, so it must be a choice.

## Decision
A job can name a Telegram chat in its options (`telegramChatId`). When it does, the deliver step also sends that chat:
1. the final photo
2. the final video (video jobs)
3. the five captions as plain text, ready to copy

Without a chat, nothing goes to Telegram. The person starting the job chooses:
- now: in the CLI, with `--telegram` (your own admin chat) or `--telegram-chat <id>`
- later: with a checkbox in the store portal, using a chat the store has connected

## Why
- **Per job, not per brand:** the store decides each time, and a brand setting can later just pre-fill the choice.
- **The bot that sends admin alerts sends this too:** no second bot or token.
- **Files are uploaded, not linked:** no signed URL leaves our side, and nothing expires in the chat.
- **Best effort, like the email:** a Telegram failure (wrong chat, bot blocked) never undoes a delivery or its credit settlement. The admin is alerted instead.

## How it works
- The `deliver` step settles the job first. Then it emails, and then it sends to Telegram if the job asks for it. Its output records `telegram: not_requested | sent | failed`.
- Captions go as plain text (never Telegram markup, since they are model output), split into messages under Telegram's 4,096-character limit, between platforms where possible.
- A finished job can be sent again by hand: `pnpm job telegram <jobId> [--telegram-chat <id>]`.
- Without `TELEGRAM_BOT_TOKEN`, sends are written to the log.

## How it was implemented
- `packages/providers`:
  - `Messenger` interface (`sendText`, `sendPhoto`, `sendVideo`)
  - `TelegramMessenger`: multipart uploads, 50 MB limit, errors without the bot-token URL
  - `LogMessenger`, `FakeMessenger`
- `packages/pipeline`:
  - `src/telegram.ts`: `sendJobToTelegram`, `isTelegramChatId`, `chunked`
  - the `deliver` step in `steps/local.ts`
  - `messenger` in `PipelineDeps`
- `packages/db`: `JobOptions.telegramChatId`. It lives in the existing JSON column, so no migration was needed.
- `apps/worker`:
  - the CLI gets `--telegram`, `--telegram-chat` and `job telegram <id>`
  - `buildWorker` makes the real sender when the bot token is set
- Tests: `packages/pipeline/test/telegram.test.ts` (7). Not sent unless asked; photo then captions; photo and video without the thumbnail; a failure keeps the delivery and alerts the admin; resend by hand; chat ID check; message splitting.
- Checked for real on 2026-12-16: photo job `d1d159f9` sent to the admin chat (1 photo, 1 caption message).

## Revisit when
The store portal is built. Then stores connect their own chat (they start the bot, and we save their chat ID) and get a checkbox on the job form. WhatsApp may matter more than Telegram to stores; ask the pilot stores.
