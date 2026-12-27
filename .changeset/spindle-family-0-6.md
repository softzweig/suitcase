---
"@softzweig/suitcase-client": patch
"@softzweig/suitcase-core": patch
"@softzweig/suitcase-drizzle": major
"@softzweig/suitcase-http": patch
"@softzweig/suitcase-react": patch
"@softzweig/suitcase-server": major
---

Move the Spindle peers onto the 0.6 family: `@softzweig/spindle-core` is `^0.3.0`,
`@softzweig/spindle-drizzle` `^0.6.0` and `@softzweig/spindle-memory` `^0.3.0`.

Repositories now page with `paginate({ where, orderBy, cursor, limit })`: Spindle replaced `list`
and renamed the page request's `filter` to `where`, so `SuitcaseRepository` and the Drizzle
repositories expose `paginate` instead of `list`. `@softzweig/suitcase-drizzle`'s
`AbstractDrizzleRepository` no longer carries a paging spec; it takes an optional `{ orderBy }`
default order instead. The in-memory repositories keep paging by `id` ascending.
