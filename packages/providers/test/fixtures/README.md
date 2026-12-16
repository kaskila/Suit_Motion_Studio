# Provider fixtures

Answers from KIE and OpenAI, used to test the adapters' parsing.

Files named `*.synthetic.json` were written by hand from the shapes the V5
n8n workflow reads (`data.state`, `data.resultJson`, `data.successFlag`,
`data.response.resultUrls`, `data.errorCode`). Replace them with recorded
real answers (`*.recorded.json`) in Phase 1 slice 3. Remove any signed URL
query strings and account details before saving a recorded answer.
