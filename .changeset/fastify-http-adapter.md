---
"@softzweig/suitcase-http": minor
---

Add `@softzweig/suitcase-http/fastify`, a thin adapter that mounts the HTTP handler on a Fastify
route, either as a plugin or as the route handler alone:

```ts
await fastify.register(suitcasePlugin, { bind });
fastify.route({ method: "POST", url: "/suitcase/*", handler: createFastifyHandler(bind) });
```

Fastify is an optional peer, imported for types only, so the package never loads a copy of its own
and a deployment that does not use Fastify does not need it installed. `bind` receives the request
as a Fetch `Request`, which means a session lookup reads `request.headers` directly. The `HttpBind`
type is now exported from `@softzweig/suitcase-http/server`.
