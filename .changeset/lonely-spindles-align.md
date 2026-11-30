---
"@softzweig/suitcase-client": patch
"@softzweig/suitcase-core": patch
"@softzweig/suitcase-drizzle": patch
"@softzweig/suitcase-http": patch
"@softzweig/suitcase-server": minor
---

Move the Spindle peers onto one release family. `@softzweig/spindle-core` and
`@softzweig/spindle-drizzle` are now `^0.1.2` and `^0.1.3`, and the optional
`@softzweig/spindle-memory` peer of `@softzweig/suitcase-server` is `^0.2.1`: memory 0.1.x expects
core 0.1.1, which no longer matches.
