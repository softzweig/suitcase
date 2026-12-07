---
"@softzweig/suitcase-react": patch
---

Fix `useUploadResource().upload()` asking every kind for an intent. The input type is now a union
over the definition's kinds, so a kind that declares no intent needs none, while a kind that
declares one still requires exactly that one:

```ts
upload({ file, kind: "userAvatar" }); // no intent declared, none sent
upload({ file, intent: { folderId }, kind: "document" }); // the kind's own intent
```
