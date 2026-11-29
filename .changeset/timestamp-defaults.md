---
"@softzweig/suitcase-core": minor
"@softzweig/suitcase-drizzle": minor
"@softzweig/suitcase-server": minor
---

Assets now carry `createdAt` and `updatedAt`, and the storage layer owns both timestamps.

- `AssetSchema` (and the `Asset` type) includes `createdAt` and a nullable `updatedAt`, matching
  resources and upload sessions.
- The Postgres and SQLite `assets` tables gain `created_at` and `updated_at`, so the shipped
  migration is regenerated. Across all three tables, `created_at` now defaults to the insert
  instant and `updated_at` defaults to null and is stamped on every update. The defaults are
  runtime-only in Drizzle, so they add no migration change of their own.
- `@softzweig/suitcase-server` exports `SuitcaseInsert` and `SuitcaseRepository`: an insert may
  leave out `id`, `createdAt` and `updatedAt` for the backend to fill. Services stop supplying
  `createdAt`, and the memory repositories apply the same defaults, so an insert never states a
  timestamp unless it is part of the work, such as pinning an upload session's `createdAt` to the
  instant its expiry was derived from.
