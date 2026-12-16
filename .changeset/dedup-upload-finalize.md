---
"@softzweig/suitcase-core": minor
"@softzweig/suitcase-drizzle": minor
"@softzweig/suitcase-server": minor
"@softzweig/suitcase-client": patch
---

Deduplicated uploads now always complete through `uploads.finalize`, so the kind's `finalize` hook and resource attachment run even when no bytes were transferred. (#86)

- `uploads.initialize` keeps reused sessions pending and returns a reuse `candidate` instead of a finalized `resource` with no upload target.
- `suitcase-client` skips only the byte transfer for reused uploads and still calls `uploads.finalize`.
- `UploadService.finalize` re-resolves a reusable candidate and runs the existing reuse branch. A deduplicated session with no candidate left fails retryably instead of promoting bytes that were never uploaded.
- `UploadSession` gains a required `deduplicated` flag, and the Postgres and SQLite schemas.