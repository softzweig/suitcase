---
"@softzweig/suitcase-drizzle": minor
---

Store instants as `timestamptz (3)` in the Postgres schema instead of `text`.

Comparisons and ordering are now the database's, not the string's: equality no longer
depends on how an ISO value is spelled, ordering no longer depends on the database
collation, and range filters, `now()` and date functions become usable. Rows still carry
the same ISO-8601 strings, so no DTO, contract, row type or mapper changed.

SQLite keeps `text`, which is its only option and correct there for canonical values.
