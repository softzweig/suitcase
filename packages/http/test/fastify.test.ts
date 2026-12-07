import { SpindleErrorCode as ServiceErrorCode } from "@softzweig/spindle-core/result";
import type { ServiceOperations } from "@softzweig/suitcase-core/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, test } from "vitest";
import {
  createFastifyHandler,
  type SuitcasePluginOptions,
  suitcasePlugin,
} from "../src/fastify.js";
import type { HttpBind } from "../src/handler.js";

const constraints = { hasIntent: true, maxSize: null, mimeTypes: null };

/** Reaching any operation but the one under test is a failure of the test itself. */
const notCalled = () => Promise.reject(new Error("not part of this test"));

/** The served operations, with `uploads.constraints` as the only real one. */
const operationsWith = (
  constraintsOperation: ServiceOperations["uploads.constraints"],
): ServiceOperations => ({
  "resources.delete": notCalled,
  "resources.resolve": notCalled,
  "resources.update": notCalled,
  "uploads.constraints": constraintsOperation,
  "uploads.finalize": notCalled,
  "uploads.initialize": notCalled,
  "usage.total": notCalled,
});

/** Every app is closed after the test that made it, so no Fastify instance outlives its test. */
const apps: FastifyInstance[] = [];

/** An app with the adapter mounted exactly the way a deployment mounts it. */
const appWith = (bind: HttpBind) => {
  const app = Fastify();

  app.route({
    method: "POST",
    url: "/suitcase/*",
    handler: createFastifyHandler(bind),
  });

  apps.push(app);

  return app;
};

/** An app with the plugin registered the way a deployment registers it. */
const pluginAppWith = (options: SuitcasePluginOptions) => {
  const app = Fastify();

  app.register(suitcasePlugin, options);
  apps.push(app);

  return app;
};

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("mounted on a Fastify route", () => {
  test("answers with what the service returned", async () => {
    const seen: unknown[] = [];
    const app = appWith(() =>
      operationsWith((kind) => {
        seen.push(kind);
        return { data: constraints, ok: true } as const;
      }),
    );

    const response = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.constraints",
      payload: { kind: "avatar" },
    });

    expect(response.statusCode).toBe(200);
    // Fastify answers with the handler's content type, adding the charset it writes strings with.
    expect(response.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(response.json()).toEqual({ data: constraints, ok: true });
    // The parsed Fastify body reaches the operation as the contract defines it.
    expect(seen).toEqual([{ kind: "avatar" }]);
  });

  test("hands bind the request as Fetch sees it", async () => {
    const seen: Request[] = [];
    const app = appWith((request) => {
      seen.push(request);
      return operationsWith(() => ({ data: constraints, ok: true }) as const);
    });

    const response = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.constraints?trace=1",
      headers: {
        authorization: "Bearer t_1",
        cookie: "session=s_1",
        host: "api.example.test:8443",
        "x-test": "yes",
      },
      payload: { kind: "avatar" },
    });

    expect(response.statusCode).toBe(200);

    const [request] = seen;
    if (request === undefined) throw new Error("Expected bind to run.");

    expect(new URL(request.url).pathname).toBe("/suitcase/uploads.constraints");
    expect(new URL(request.url).search).toBe("?trace=1");
    // The url the handler sees is absolute, built from the request's own origin.
    expect(new URL(request.url).origin).toBe("http://api.example.test:8443");
    expect(request.method).toBe("POST");
    expect(request.headers.get("authorization")).toBe("Bearer t_1");
    expect(request.headers.get("cookie")).toBe("session=s_1");
    expect(request.headers.get("x-test")).toBe("yes");
  });

  test("binds once per request, awaiting what bind answers", async () => {
    const seen: Request[] = [];
    const app = appWith(async (request) => {
      seen.push(request);
      return operationsWith(() => ({ data: constraints, ok: true }) as const);
    });

    const first = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.constraints",
      payload: { kind: "avatar" },
    });
    const second = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.constraints",
      payload: { kind: "avatar" },
    });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    // The services are bound per request, never shared between two calls.
    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBe(seen[1]);
  });

  test("refuses a body the operation does not accept", async () => {
    const app = appWith(() => operationsWith(notCalled));

    const response = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.constraints",
      payload: { kind: 12 },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "invalid_input", ok: false });
  });

  test("refuses an operation it does not serve", async () => {
    const app = appWith(() => operationsWith(notCalled));

    const response = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.nope",
      payload: {},
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: "not_found", ok: false });
  });

  test("reads a request without a body as no input", async () => {
    const app = appWith(() => operationsWith(notCalled));

    const response = await app.inject({ method: "POST", url: "/suitcase/uploads.constraints" });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "invalid_input", ok: false });
  });

  test("reads a body a custom parser left as bytes", async () => {
    const seen: unknown[] = [];
    const app = appWith(() =>
      operationsWith((kind) => {
        seen.push(kind);
        return { data: constraints, ok: true } as const;
      }),
    );

    // A consumer that needs the raw body hands Fastify the bytes instead of the parsed value.
    app.addContentTypeParser("application/json", { parseAs: "buffer" }, (_request, body, done) => {
      done(null, body);
    });

    const response = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.constraints",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ kind: "avatar" }),
    });

    expect(response.statusCode).toBe(200);
    expect(seen).toEqual([{ kind: "avatar" }]);
  });

  test("turns a thrown service error into the matching status", async () => {
    const app = appWith(() =>
      operationsWith(() => {
        throw Object.assign(new Error("The file is too large."), {
          code: ServiceErrorCode.PRECONDITION_FAILED,
          details: { maxSize: 1_000 },
        });
      }),
    );

    const response = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.constraints",
      payload: { kind: "avatar" },
    });

    expect(response.statusCode).toBe(412);
    // The refusal keeps the handler's content type, so the body is read as the wire promises.
    expect(response.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(response.json()).toEqual({
      code: "precondition_failed",
      details: { maxSize: 1_000 },
      message: "The file is too large.",
      ok: false,
    });
  });

  test("keeps an unexpected failure opaque", async () => {
    const app = appWith(() =>
      operationsWith(() => {
        throw new Error('relation "assets" does not exist');
      }),
    );

    const response = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.constraints",
      payload: { kind: "avatar" },
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      code: "unknown",
      message: "The operation failed.",
      ok: false,
    });
  });

  test("keeps a failing bind opaque", async () => {
    const app = appWith(() => {
      throw new Error('the session store "sessions" is down');
    });

    const response = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.constraints",
      payload: { kind: "avatar" },
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      code: "unknown",
      message: "The operation failed.",
      ok: false,
    });
  });

  test("answers its own failure in the wire's shape", async () => {
    const app = appWith(() => operationsWith(notCalled));

    // An origin the adapter cannot read fails before the handler runs.
    const response = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.constraints",
      headers: { host: "not a host" },
      payload: { kind: "avatar" },
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      code: "unknown",
      message: "The operation failed.",
      ok: false,
    });
  });
});

describe("registered as a Fastify plugin", () => {
  /** The bind every plugin test uses: one answer, from the one real operation. */
  const answer = () => operationsWith(() => ({ data: constraints, ok: true }) as const);

  test("mounts the route where the plugin says by default", async () => {
    const app = pluginAppWith({ bind: answer });

    const response = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.constraints",
      payload: { kind: "avatar" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ data: constraints, ok: true });
  });

  test("mounts the route where the url option says", async () => {
    const app = pluginAppWith({ bind: answer, url: "/api/files/" });

    const mounted = await app.inject({
      method: "POST",
      url: "/api/files/uploads.constraints",
      payload: { kind: "avatar" },
    });
    const elsewhere = await app.inject({
      method: "POST",
      url: "/suitcase/uploads.constraints",
      payload: { kind: "avatar" },
    });

    expect(mounted.statusCode).toBe(200);
    expect(elsewhere.statusCode).toBe(404);
  });

  test("composes with Fastify's prefix", async () => {
    const app = pluginAppWith({ bind: answer, prefix: "/api" });

    const response = await app.inject({
      method: "POST",
      url: "/api/suitcase/uploads.constraints",
      payload: { kind: "avatar" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ data: constraints, ok: true });
  });
});
