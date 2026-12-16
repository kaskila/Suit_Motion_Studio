# Open questions

When a question is answered, write a decision record and move the row to "Answered".

| # | Question | Needed by | How to decide |
| --- | --- | --- | --- |
| O1 | How long do KIE result links stay valid? | Phase 1 | Check KIE docs and test. Doesn't change the design (we copy straight away), but sets how urgent the copy retry is |
| O2 | Does KIE support callbacks on image-to-image and Veo extend, with what payload? | Phase 1 | Test each endpoint. If not, those steps use polling only |
| O3 | Flutterwave or Zoyk | Phase 5 | Fees, settlement time to a Zambian account, MTN and Airtel coverage, sandbox quality |
| O4 | Fly.io or Railway for the worker | Phase 3 | Region latency to Neon, price for one always-on small machine |
| O5 | Hold flagged results for every brand, or only new brands | Gate 2 | Pilot pass rate |
| O6 | Credit prices, pack sizes, expiry | Gate 2 | Measured cost × 8–10, and what pilot stores pay photographers today. Placeholders now: photo 1, video 4 (`packages/config/src/constants.ts`) |
| O7 | Retention periods | Phase 5 | Legal review under the Zambia Data Protection Act 2021 |
| O8 | Video QA thresholds | Phase 2 | Calibration |
| O9 | Product name and domain | Phase 4 | — |
| O10 | Music library source and licence | Phase 1 | Buy a small royalty-free pack with a commercial licence that covers redistribution on social platforms |
| O11 | Post to the store's social accounts automatically? | After Gate 3 | V4 had Facebook and LinkedIn posting nodes, mostly disabled. It would need each store's own OAuth connection and the platforms' review of our app. Ask pilot stores whether they would use it |

## Answered

| # | Question | Answer | Record |
| --- | --- | --- | --- |
| — | Does KIE extend return 8 s or 16 s? | 8 s, the extension only | [0006](0006-kie-extend-returns-8s.md) |
