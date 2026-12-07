---
"@softzweig/suitcase-server": major
---

Asset rows now store the definition key, which the active definition maps to the storage adapter. This reverses 1.x, where the row stored the physical storage name. Multiple keys may point at the same physical bucket with their own access policy. `createSuitcaseServer` is now async and awaits every bucket config before returning. Rows written by 1.x must be updated to their keys. (#80)
