---
"@softzweig/suitcase-server": minor
---

Add `withTransaction(tx)` to `SuitcaseServer`, and make the server Spindle `Transactional` with the `FOLLOWS_CONTEXT` context-following marker, so operations join a transaction the caller already opened in their own Spindle execution: explicitly through `withTransaction`, or automatically when a Spindle service context holds the server. Every transaction Suitcase opens nests on the given transaction as a savepoint and commits or rolls back with it. Also export the `SuitcaseServices` type.
