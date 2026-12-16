# 04 · Providers

A *provider* is an outside service the platform pays or calls. Each has an **adapter** in `packages/providers/src/` that hides the service's own API behind a small interface. The pipeline only knows the interfaces, which is what lets tests swap in fakes and lets OpenAI and Claude be swapped for each other. Record: [0024](../decisions/0024-provider-adapters.md).

## KIE: images and videos

KIE (`api.kie.ai`) resells image and video models. Everything goes through its **market jobs API**:

- `POST /api/v1/jobs/createTask` starts a task and returns a task id.
- `GET /api/v1/jobs/recordInfo?taskId=…` reports its state: `waiting`, `queuing`, `generating`, `success` or `fail`. On success, `resultJson` holds the output links.
- KIE can also call us back when a task finishes. Until the web app exists to receive that, the worker polls.

| Task | Model | Request |
| --- | --- | --- |
| Model photo | `gpt-image-2-image-to-image` | prompt + the store photo, 9:16 |
| First 8-second clip | `veo-3-1`, tier `veo3_lite` | prompt + the approved photo as first frame, 9:16, 720p, 8 s |
| Next 8 seconds | `veo/extend`, tier `lite` | the first task's id + a continuation prompt; returns the whole 16 s video |

Prices are in KIE credits (1 credit ≈ $0.005): about 6 for an image and 30 for each Veo task. Veo 3 Fast was withdrawn in December 2026, so the platform moved to Veo 3.1 Lite ([0029](../decisions/0029-veo-3-1-lite.md)). Veo 3.1's extend returns the whole 16 s video, not just the new part ([0006](../decisions/0006-kie-extend-returns-8s.md)).

## OpenAI or Claude: reading and writing

One interface, `LlmClient`, with two methods: `json()` (ask a question, get back JSON that matches a zod schema) and the image variant used for judging. Six prompts use it: `suit_analysis`, `image_prompt`, `image_judge`, `video_segment_1`, `video_extension`, `captions`.

`LLM_PROVIDER` chooses the adapter ([0027](../decisions/0027-openai-or-claude.md)):

| | OpenAI (`openai.ts`) | Claude (`anthropic.ts`) |
| --- | --- | --- |
| How it connects | plain HTTPS calls | the official `@anthropic-ai/sdk` |
| Default models | `gpt-4.1` for photos, `gpt-4.1-mini` for text | `claude-opus-5-5` for both |
| Structured answers | JSON schema response format | structured outputs (`output_config.format`) built from the same zod schema |
| Extra | | thinking effort set per prompt (high for analysis and judging, medium for writing); server-side fallback if a request is refused |

Either way, the answer is checked again against the zod schema, and the cost of each call is worked out from the token counts and stored on the step.

## Email and Telegram

- **Resend** sends the "your job is ready" email. Without a key, `LogMailer` prints the email instead.
- **Telegram** is used twice, with the same bot:
  - **Alerts** to the admin chat: a job needs review, a provider is out of credit, a step keeps failing.
  - **Delivery** ([0028](../decisions/0028-optional-telegram-delivery.md)): if the job asked for it, the final photo or video and the captions are uploaded to a chat. Files are sent as uploads (not links), up to 50 MB. Error messages never include the request address, because it contains the bot token.

## Errors in one shape

Every adapter turns failures into a `ProviderError` with a **kind**: `timeout`, `network`, `rate_limited`, `unavailable`, `invalid_request`, `unauthorized`, `insufficient_balance`, `content_policy`, `generation_failed`, `bad_response`. The step runner decides what to do from the kind alone: retry later, send to review, or fail. For example, "insufficient_quota" or "credit balance is too low" is `insufficient_balance`: it is **not** retried, and the admin is told which provider needs topping up.

## Fakes

`fake.ts` has a stand-in for each adapter: `FakeKie`, `FakeLlm`, `FakeFileStore`, `FakeMailer`, `FakeMessenger`, `FakeAlerts`. They return planned answers, record what was asked, and can be told to fail. Tests and `FAKE_PROVIDERS=1` runs use them, so most development costs nothing.
