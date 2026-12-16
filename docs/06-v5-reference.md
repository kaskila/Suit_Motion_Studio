# 06 · n8n V5 reference

The V5 workflow ([reference/n8n-workflow-v5.json](reference/n8n-workflow-v5.json)) is the working reference for behaviour and prompts until Phase 3 replaces it.

## V5 flow

```mermaid
flowchart LR
  F[Creative Form] --> U[imgbb upload]
  U --> D{Image to video directly?}
  D -- No --> AN[Analyze image] --> IP[Image prompt agent] --> IG[KIE gpt-image-2] --> PI[Poll image] --> PV{Photo or video?}
  D -- Yes --> AG1[Analyze store photo] --> VP
  PV -- Photo --> TGP[Telegram photo]
  PV -- Video --> TGI[Telegram photo] --> AG[Analyze gen image] --> VP[Veo prompt agent]
  VP --> V1[KIE Veo 0-8 s] --> PV1[Poll] --> EX[Extension agent] --> V2[KIE Veo extend 8-16 s] --> PV2[Poll]
  PV2 --> M[fal.ai merge] --> C[Caption agent] --> DR[Drive upload] --> GS[Sheets log] --> TGN[Telegram notification]
```

## Node to platform mapping

| V5 node(s) | Platform |
| --- | --- |
| Creative Form | New job form (portal and admin). Fields become Job columns and options |
| Get Image URL1 (imgbb) | Upload to private R2 + `Asset(source_photo)` |
| If7 (Image to Video Directly?) | `Job.directImage` |
| Analyze image | `analyze` step that returns a structured `SuitSpec` instead of free text |
| Generate Image Prompt + OpenAI Chat Model1 | `image_prompt` template + `TextGenerator` |
| Nano Gen Image, Wait, Get Gen Image, Check Status, Image Poll Limit | `image` step: KIE adapter, callback + polling, poll limit from settings |
| *(not in V5)* | `image_qa` step |
| If6 (Photo/Video) | `Job.type` |
| Get Gen Image2/3, Send Gen Image/1 (Telegram) | Results page + email. Telegram only for admin alerts |
| Analyze Gen Image / Analyze Gen Image1 + Set nodes | Not needed: the `SuitSpec` and the approved image are already known |
| Generate Vedo Prompt | `video_segment_1` template |
| Veo Gen Video, Wait1, Get Gen Video, If, If3, Video Poll Limit | `video_1` step |
| Video Extension Manager2, Extend Gen Video1, Wait4, Get Gen Video2, If2, If5, Extension Poll Limit | `extend` step |
| Set_Video_URL, Merge Video Clips (fal.ai), Get Merged Video | `merge` step (ffmpeg) |
| *(not in V5)* | `video_qa` step |
| Caption Manager + Brain + Structured Output Parser | `captions` step with zod |
| Upload file (Drive) | R2 + signed download links |
| Update Database (Sheets) | Job, JobStep and Asset tables + reports |
| Send Notification (Telegram) | `deliver` step: email to the store |
| Send Error Msg*, Send Msg Error*, Timeout Alert* | Retry policy, auto-refund, admin alerts |

## Known V5 bugs

These don't need fixing if V5 is retired after Phase 3. If V5 keeps serving pilot jobs until then, fix the first two.

| Node | Bug | Fix |
| --- | --- | --- |
| Merge Video Clips | Uses `httpHeaderAuth` but has no credential attached, so the fal.ai call has no key | Attach the fal.ai credential |
| Upload file → Send Notification | The Drive file is never shared, so `webContentLink` won't open for anyone else | Add a Drive "share" step (anyone with the link: reader) |
| Send Error Msg2 | Reports `$('Veo Gen Video').item.json.msg` for an **extend** failure | Use `$('Extend Gen Video1').item.json.msg` |
| Update Database | `Gen_Image_Link` expression ends in `\n`, which breaks the row matching | Remove the newline |
| Merge Video Clips | JSON body built by joining strings (`"{{ $json.firstVideo_URL }}"`) | `{{ JSON.stringify(...) }}` |
| Upload file | Name is only the date, so two videos on one day get the same name | Add the brand and execution ID to the name |
| Error emails | Always go to the admin, never to the store's `Email Address` | Platform: the store gets a failure email with a refund notice |
| Analyze image path | `$('Analyze image').item.json['0'].content[0].text` depends on the node's output shape, which breaks easily | Platform: `analyze` returns typed `SuitSpec` |
| Image prompt | Skin tone, age band and gender are fixed in the system prompt | Platform: template variables from job options |

## Behaviour to keep from V5

- Image poll every 30 s, video poll every 60 s, 20 polls max per attempt.
- Veo model `veo3_fast`, aspect 9:16, `enableTranslation: true`.
- Image model `gpt-image-2-image-to-image` on KIE with the source photo as reference.
- Segment prompts: no speech, no text, no logos, slow confident walk (0–8 s), slowing to a composed stop (8–16 s), same person, suit, place and camera.
- Captions for Facebook, Instagram, TikTok, LinkedIn and YouTube Shorts with no hard selling.

## What V4 adds to the picture

V4 (`SuitFinders Motion Studio_V4.json`, shared on 2026-12-16) came before V5. It is **not** kept in the repo, because it contains working keys written into its nodes. What it shows:

- **Keys written inline:**
  - the KIE bearer token, in the poll nodes
  - the fal.ai key, in Merge Video Clips
  - a Facebook page access token, in FaceBook Post
  All three must be rotated (see [01-architecture.md](01-architecture.md), Secrets).
  - The KIE key is used for local development until it is rotated. It lives only in the git-ignored `.env`, and was checked on 2026-12-16 with the free credit-balance call (`GET /api/v1/chat/credit`).
- **Auto-posting:** nodes for a Facebook Graph upload, a LinkedIn video upload (register, upload, post), a LinkedIn organization post and a "Zapier to Buffer" sheet. Most were disabled. The platform delivers files and captions for the store to post itself. Auto-posting is open question O11.
- **An earlier extension prompt** (`Video Extension Manager`, disabled) used three more form inputs: the outcome goal, the wearing occasion and the brand mood. V5 dropped them. They could come back as job options if calibration shows the videos look too similar.
- **Admin Telegram chat:** V4 sent previews and notices to one admin chat. Its ID is now `TELEGRAM_ADMIN_CHAT_ID` in the local `.env`. The bot token was a stored n8n credential, not inline, so it still has to be copied from Telegram's BotFather.
- **Same bugs as V5, plus one:** `Check State` treated any `code <= 400` as success, so a KIE 400 error moved on as if the task had started. The platform accepts only `code 200` (`parseSubmit` in `packages/providers/src/kie.ts`).
- **Same shapes as V5:** the same KIE endpoints, the same poll fields (`data.state` and `data.resultJson` for images, `data.response.resultUrls` and `data.errorCode` for Veo), the same models and the same 30 s and 60 s waits. Nothing in V4 changes the adapters.

