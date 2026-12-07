import { SpindleErrorCode } from "@softzweig/spindle-core/result";
import type {
  FastifyInstance,
  FastifyPluginOptions,
  FastifyRequest,
  RouteHandlerMethod,
} from "fastify";
import { createHttpHandler, type HttpBind } from "./handler.js";

/**
 * Mounts Suitcase on a Fastify route. Fastify parses the body and owns the reply, so the adapter
 * only presents the incoming request as a Fetch `Request` and copies the handler's `Response` back.
 *
 * Fastify is imported for types only, so this package never loads a Fastify of its own: the
 * consumer's copy is the one in use, and `fastify` stays an optional peer.
 *
 * @example
 * ```ts
 * fastify.route({
 *   method: "POST",
 *   url: "/suitcase/*",
 *   handler: createFastifyHandler((request) => server.forExecution(auth(request)).operations),
 * });
 * ```
 *
 * @human
 */
export function createFastifyHandler(bind: HttpBind): RouteHandlerMethod {
  const handler = createHttpHandler(bind);

  return async function suitcaseRoute(request, reply) {
    try {
      const response = await handler(fetchRequestOf(request));

      reply.status(response.status);
      response.headers.forEach((value, name) => {
        reply.header(name, value);
      });

      return reply.send(await response.text());
    } catch (error) {
      // Only wiring faults get here, and their messages name adapter internals. The handler keeps
      // its own unexpected failures opaque too, so the wire stays free of driver detail either way.
      request.log.error({ err: error }, "Suitcase endpoint failed");
      return reply.status(500).send({
        code: SpindleErrorCode.UNKNOWN,
        message: "The operation failed.",
        ok: false,
      });
    }
  };
}

/** What {@link suitcasePlugin} is registered with. */
export interface SuitcasePluginOptions extends FastifyPluginOptions {
  /** Answers each request with the services its operations run against. */
  readonly bind: HttpBind;
  /** Where the operations are mounted, `/suitcase` by default. One segment below it per call. */
  readonly url?: string;
}

/**
 * Registers the Suitcase route the way a Fastify plugin does: {@link createFastifyHandler} plus
 * the route around it. Every operation answers one path segment below `url`, which is `/suitcase`
 * unless set, so `uploads.initialize` is served at `POST /suitcase/uploads.initialize`.
 *
 * Fastify's `prefix` register option prefixes that mount like it does any other route, so
 * registering with `{ prefix: "/api" }` serves `/api/suitcase/{operation}`.
 *
 * @example
 * ```ts
 * await fastify.register(suitcasePlugin, {
 *   bind: (request) => server.forExecution(auth(request)).operations,
 * });
 * ```
 */
export function suitcasePlugin(
  fastify: FastifyInstance,
  { bind, url = "/suitcase" }: SuitcasePluginOptions,
): void {
  fastify.route({
    method: "POST",
    url: `${url.replace(/\/+$/, "")}/*`,
    handler: createFastifyHandler(bind),
  });
}

/** The Fetch view of a Fastify request: same method, url and headers, in the same shape. */
function fetchRequestOf(request: FastifyRequest): Request {
  const origin = `${request.protocol}://${request.headers.host ?? "localhost"}`;

  return new Request(new URL(request.url, origin), {
    body: bodyOf(request.body),
    headers: headersOf(request.headers),
    method: request.method,
  });
}

/**
 * Fastify has already parsed a JSON body into a value, so it is encoded again for the handler to
 * read. A custom parser may hand over raw bytes instead, which the request then owns as a copy.
 */
function bodyOf(body: unknown): ArrayBuffer | string | undefined {
  if (body == null) return undefined;
  if (body instanceof Uint8Array) return new Uint8Array(body).buffer;

  return JSON.stringify(body);
}

/** Node's header bag as Fetch sees it, repeating a header that arrived more than once. */
function headersOf(headers: FastifyRequest["headers"]): Headers {
  const result = new Headers();

  for (const [name, value] of Object.entries(headers)) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (entry != null) result.append(name, entry);
    }
  }

  return result;
}
