---

title: http
description: Fetch transport and request handler.
---

`@softzweig/suitcase-http` is the HTTP binding. Both halves speak the Fetch API, so the package runs
in browsers, workers, Node, Bun, and Deno without configuration.

## Client transport

```ts
import { createHttpTransport } from "@softzweig/suitcase-http";

const transport = createHttpTransport({
  url: "/api/suitcase",
  headers: { authorization: `Bearer ${token}` },
});
```

`headers` and `fetch` are optional. Anything that changes between calls belongs in `configure`,
which is asked before every call and wins over the fixed options:

```ts
const transport = createHttpTransport({
  url: "/api/suitcase",
  configure: () => ({ headers: { "x-user": currentUser() } }),
});
```

## Server handler

```ts
import { createHttpHandler } from "@softzweig/suitcase-http/server";

const handler = createHttpHandler(
  (request) => server.forExecution({ userId: authorize(request) }).operations,
);

export default { fetch: handler };
```

`bind` runs once per request. Read the session there and hand `forExecution` the context it returns.

In a Next.js App Router route, export the handler as `POST`:

```ts
export const POST = handler;
```

## Fastify

`@softzweig/suitcase-http/fastify` mounts the same handler on a Fastify route, either as a plugin
that registers the route for you:

```ts
import { suitcasePlugin } from "@softzweig/suitcase-http/fastify";

// Serves POST /suitcase/{operation} unless `url` moves the mount.
await fastify.register(suitcasePlugin, {
  bind: (request) => server.forExecution({ userId: authorize(request) }).operations,
});
```

or as the handler alone, for a route you declare yourself:

```ts
import { createFastifyHandler } from "@softzweig/suitcase-http/fastify";

fastify.route({
  method: "POST",
  url: "/suitcase/*",
  handler: createFastifyHandler(
    (request) => server.forExecution({ userId: authorize(request) }).operations,
  ),
});
```

The plugin serves `POST /suitcase/{operation}`. Set its `url` option to mount it elsewhere.
Fastify's `prefix` register option also prefixes that mount, so `{ prefix: "/api" }` serves
`/api/suitcase/{operation}`. Fastify is an optional peer: only a deployment that imports this entry
point needs it, and the adapter imports Fastify for types only, so the package never loads a copy
of its own. `bind` receives the request as a Fetch `Request`, so a session lookup reads
`request.headers` directly. Fastify parses the JSON body and owns the reply; the adapter copies the
status, headers, and body back.

## The wire

`POST {mount}/{operation}` with the operation input as JSON, answered with a `SpindleResult`.

| Outcome               | Status | Body                                     |
| --------------------- | ------ | ---------------------------------------- |
| success               | 200    | `{ ok: true, data }`                     |
| `not_found`           | 404    | `{ ok: false, code, message, details? }` |
| `invalid_input`       | 400    | As above, with `details.issues`          |
| `forbidden`           | 403    | As above                                 |
| `conflict`            | 409    | As above                                 |
| `precondition_failed` | 412    | As above                                 |
| `limited`             | 429    | As above                                 |
| `unavailable`         | 503    | As above                                 |
| `unknown`             | 500    | As above, message kept opaque            |

## Two properties

- **No bytes cross this transport.** Uploads go straight to the presigned target, so every call is
  a small JSON document.
- **`call` takes no signal.** Aborting cancels an upload between steps rather than interrupting a
  request in flight.

A response that is not a valid `SpindleResult`, such as a gateway page or an empty body, is refused
as `unknown` with the status in `details`.
