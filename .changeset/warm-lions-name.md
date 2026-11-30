---
"@softzweig/suitcase-server": minor
---

Add `createKey` to resource definitions, so a kind can name where a newly created asset is stored instead of falling back to the upload session's key. The generator receives the upload session, the resolved owner, the execution context, and a transaction view. It runs only when an asset is actually created: a deduplicated upload keeps the key the existing asset already stores, and a stored key is never regenerated. Leading slashes are stripped, so a predictable prefix such as `avatars/` can drive cache predicates like `shouldCache`.
