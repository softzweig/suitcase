---
"@softzweig/suitcase-client": minor
"@softzweig/suitcase-core": minor
"@softzweig/suitcase-drizzle": minor
"@softzweig/suitcase-http": minor
"@softzweig/suitcase-react": minor
"@softzweig/suitcase-server": minor
---

Move the Spindle peers onto the 0.7 family: `@softzweig/spindle-core` is `^0.4.0`,
`@softzweig/spindle-drizzle` `^0.7.0` and `@softzweig/spindle-memory` `^0.3.2`.

Spindle 0.7 adds ranked PostgreSQL full-text search pagination: `PostgresRepository.search()` and
`buildSearchVector()` (exported from `@softzweig/spindle-drizzle/pg-core`), with the abstract
repository's page orchestration extracted into a protected `paginateRows()` method. The family
also carries the 0.3.1 patch, `SpindlePaginationError`, a `TypeError` subclass thrown for every
page request the pagination layer refuses, so a transport can map a bad page request without
catching every `TypeError`. No existing public API changes.
