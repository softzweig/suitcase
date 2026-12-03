---
"@softzweig/suitcase-client": patch
"@softzweig/suitcase-core": patch
"@softzweig/suitcase-drizzle": minor
"@softzweig/suitcase-http": patch
"@softzweig/suitcase-react": patch
"@softzweig/suitcase-server": patch
---

Move the Spindle peers onto the 0.3 family: `@softzweig/spindle-core` is `^0.2.0`,
`@softzweig/spindle-drizzle` `^0.3.0` and `@softzweig/spindle-memory` `^0.2.2`.

The drizzle bindings now type filters as `DrizzleEntityFilter`, Spindle's `EntityFilter` extended
with `DrizzleFilterValue`, so operator conditions (`ilike`, ranges and comparisons) work in every
filter a repository takes. The HTTP transport maps the new `limited` code to 429.
