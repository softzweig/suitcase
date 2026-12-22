import { SpindleErrorCode as ServiceErrorCode } from "@softzweig/spindle-core/result";
import { Service, type ServiceContext, ServiceError } from "@softzweig/spindle-core/service";
import { createMemoryJobQueue } from "@softzweig/suitcase-job-queue";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createMemoryBucketConfig, createMemoryRepositories } from "../src/memory/index.js";
import type { ServerAdapters } from "../src/server.js";
import { createSuitcaseServer } from "../src/server.js";
import { Suitcase } from "../src/suitcase.js";

const UPLOAD_BUCKET = "upload";
const ASSET_BUCKET = "assets";
/** Storage names deliberately differ from the definition keys, as a real deployment's do. */
const UPLOAD_STORAGE = "suitcase-test-upload";
const ASSET_STORAGE = "suitcase-test-assets";

/** What the client claims about the file; both tests upload the same one. */
const claims = {
  hashAlgorithm: "sha256",
  hashHex: "a".repeat(64),
  size: 3,
  mimeType: "image/png",
} as const;

/** A server on in-memory everything, wired the way a deployment would wire it. */
const givenServer = async (authorize = true) => {
  const buckets = {
    [UPLOAD_BUCKET]: createMemoryBucketConfig(UPLOAD_STORAGE),
    [ASSET_BUCKET]: createMemoryBucketConfig(ASSET_STORAGE),
  };

  const finalized: { owner: { userId: string }; resourceId: string }[] = [];

  const definition = Suitcase.withBuckets(buckets).withResources(({ owner, read, resource }) => {
    const user = owner({ schema: z.object({ userId: z.string() }), authorize: () => authorize });

    return {
      userAvatar: resource("userAvatar", {
        bucket: ASSET_BUCKET,
        owner: user,
        read: read({ expose: () => true }),
        upload: user.upload({
          ownedBy: () => ({ userId: "u_1" }),
          finalize: ({ owner: uploadOwner, resource: uploaded }) => {
            finalized.push({ owner: uploadOwner, resourceId: uploaded.id });
          },
        }),
      }),
    };
  });

  const { assets, resources, uploadSessions, transaction } = createMemoryRepositories();
  const adapters: ServerAdapters = {
    repositories: { assets, resources, uploadSessions },
    transaction,
    // The jobs the server defines run in this process, so a test can wait for them.
    createJobQueue: (handlers) => createMemoryJobQueue(handlers),
  };

  const server = await createSuitcaseServer(definition, adapters);

  return {
    buckets,
    finalized,
    server,
    repositories: adapters.repositories,
    transaction,
    api: server.forExecution({}),
  };
};

type Given = Awaited<ReturnType<typeof givenServer>>;

const startUpload = ({ api }: Given) =>
  api.uploads.initialize({
    kind: "userAvatar",
    claims: { ...claims, fileName: "cat.png" },
  });

/** Runs an upload all the way to a resource. */
const givenResource = async (given: Given) => {
  const started = await startUpload(given).unwrap();

  await given.buckets[UPLOAD_BUCKET].storage.put({
    key: `uploads/${started.upload.id}`,
    body: new Uint8Array(claims.size),
    contentType: claims.mimeType,
    checksum: { hashAlgorithm: claims.hashAlgorithm, hashHex: claims.hashHex },
  });

  await given.api.uploads.finalize({ uploadId: started.upload.id }).unwrap();

  const [session] = await given.repositories.uploadSessions.findMany({ id: started.upload.id });
  const [resource] = await given.repositories.resources.findMany({ id: session?.resourceId ?? "" });
  const [asset] = await given.repositories.assets.findMany({ id: resource?.assetId ?? "" });

  if (!resource || !asset) throw new Error("the upload did not produce a resource with an asset");

  return { session, resource, asset };
};

/** A server with one uploaded resource, its purge queue paused so a test controls the job. */
const givenPausedResource = async () => {
  const given = await givenServer();
  const { resource, asset } = await givenResource(given);

  await given.server.jobs.onIdle();
  given.server.jobs.pause();

  return { ...given, resource, asset };
};

describe("createSuitcaseServer", () => {
  describe("forExecution", () => {
    it("binds the request's execution without asking for it again", async () => {
      const given = await givenServer();

      const started = await startUpload(given).unwrap();

      await expect(
        given.repositories.uploadSessions.findById(started.upload.id),
      ).resolves.toMatchObject({
        status: "pending",
        owner: { userId: "u_1" },
        fileName: "cat.png",
      });
    });

    it("hands the caller the result instead of throwing", async () => {
      const given = await givenServer(false);

      // The denial is a value, so a transport decides what it means.
      await expect(startUpload(given).run()).resolves.toMatchObject({
        ok: false,
        code: ServiceErrorCode.FORBIDDEN,
      });

      await expect(startUpload(given).unwrap()).rejects.toMatchObject({
        code: ServiceErrorCode.FORBIDDEN,
      });
    });

    it("finalizes a reused upload and attaches the existing resource to its owner", async () => {
      const given = await givenServer();
      const { resource } = await givenResource(given);

      const started = await startUpload(given).unwrap();
      expect(started).toMatchObject({ reused: true, candidate: resource });
      expect(started).not.toHaveProperty("target");
      await expect(
        given.repositories.uploadSessions.findById(started.upload.id),
      ).resolves.toMatchObject({ status: "pending", resourceId: null });

      // No bytes were stored for this session; finalize resolves the candidate and runs the kind.
      const finalizedResult = await given.api.uploads
        .finalize({ uploadId: started.upload.id })
        .unwrap();

      expect(finalizedResult.resource.id).toBe(resource.id);
      // The initial upload and the reused finalize both ran the kind finalizer for the owner.
      expect(given.finalized).toEqual([
        { owner: { userId: "u_1" }, resourceId: resource.id },
        { owner: { userId: "u_1" }, resourceId: resource.id },
      ]);
      await expect(
        given.repositories.resources.findMany({ kind: "userAvatar" }),
      ).resolves.toHaveLength(1);
      await expect(
        given.repositories.uploadSessions.findById(started.upload.id),
      ).resolves.toMatchObject({ status: "completed", resourceId: resource.id });
    });

    it("serves the resource and asset endpoints from the same handle", async () => {
      const given = await givenServer();
      const { session, resource, asset } = await givenResource(given);

      expect(session).toMatchObject({ status: "completed", resourceId: resource.id });

      const [download] = await given.api.resources
        .resolve({ requestedIds: [resource.id], claims: {} })
        .unwrap();

      expect(download).toMatchObject({
        ok: true,
        id: resource.id,
        label: null,
        fileName: "cat.png",
      });

      await expect(
        given.api.assets.createDownloadUrl({ asset, expiresInSeconds: 60 }).unwrap(),
      ).resolves.toMatchObject({ type: "signed" });
    });

    it("purges a deleted resource's bytes once the queue runs the job", async () => {
      const given = await givenServer();
      const { resource, asset } = await givenResource(given);

      await given.api.resources.delete({ resourceId: resource.id }).unwrap();
      await given.server.jobs.onIdle();

      await expect(given.repositories.resources.findById(resource.id)).resolves.toBeNull();
      await expect(given.repositories.assets.findById(asset.id)).resolves.toBeNull();
      await expect(given.buckets[ASSET_BUCKET].storage.head(asset.key)).resolves.toBeNull();
    });

    it("purges the upload bucket object once the finalize cleanup runs", async () => {
      const given = await givenServer();
      const { session, asset } = await givenResource(given);

      await given.server.jobs.onIdle();

      await expect(
        given.buckets[UPLOAD_BUCKET].storage.head(`uploads/${session?.id}`),
      ).resolves.toBeNull();
      await expect(given.buckets[ASSET_BUCKET].storage.head(asset.key)).resolves.toBeTruthy();
    });
  });

  describe("withTransaction", () => {
    it("rolls an operation back with the caller's transaction", async () => {
      const { server, repositories, transaction, resource, asset } = await givenPausedResource();

      await expect(
        transaction({ isInTransaction: false }, async (tx) => {
          await server
            .withTransaction(tx)
            .forExecution({})
            .resources.delete({ resourceId: resource.id })
            .unwrap();

          // The resource delete and the asset mark both joined the caller's transaction.
          await expect(repositories.resources.findById(resource.id)).resolves.toBeNull();
          await expect(repositories.assets.findById(asset.id)).resolves.toMatchObject({
            status: "deleted",
          });

          throw new Error("rollback");
        }),
      ).rejects.toThrow("rollback");

      server.jobs.start();
      await server.jobs.onIdle();

      await expect(repositories.resources.findById(resource.id)).resolves.toEqual(resource);
      await expect(repositories.assets.findById(asset.id)).resolves.toEqual(asset);
    });

    it("commits an operation with the caller's transaction", async () => {
      const { server, repositories, transaction, resource, asset } = await givenPausedResource();

      await transaction({ isInTransaction: false }, async (tx) => {
        await server
          .withTransaction(tx)
          .forExecution({})
          .resources.delete({ resourceId: resource.id })
          .unwrap();
      });

      await expect(repositories.resources.findById(resource.id)).resolves.toBeNull();
      await expect(repositories.assets.findById(asset.id)).resolves.toMatchObject({
        status: "deleted",
      });

      server.jobs.start();
      await server.jobs.onIdle();
      await expect(repositories.assets.findById(asset.id)).resolves.toBeNull();
    });

    it("requires a context bound to a transaction", async () => {
      const given = await givenServer();

      expect(() => given.server.withTransaction({ isInTransaction: false })).toThrow(
        "withTransaction requires a context bound to a transaction",
      );
    });
  });

  describe("Transactional binding", () => {
    it("joins the transaction of a Spindle service context", async () => {
      const { server, repositories, transaction, resource, asset } = await givenPausedResource();

      type Context = ServiceContext<{ readonly suitcase: typeof server }>;

      class SuitcaseCaller extends Service<Context> {
        deleteThenRollback(resourceId: string) {
          return this.prepareTransaction(async (ctx) => {
            await ctx.suitcase.forExecution({}).resources.delete({ resourceId }).unwrap();

            throw ServiceError.preconditionFailed("rollback");
          });
        }
      }

      const caller = new SuitcaseCaller({ isInTransaction: false, suitcase: server }, transaction);

      await expect(caller.deleteThenRollback(resource.id).unwrap()).rejects.toThrow("rollback");

      server.jobs.start();
      await server.jobs.onIdle();

      await expect(repositories.resources.findById(resource.id)).resolves.toEqual(resource);
      await expect(repositories.assets.findById(asset.id)).resolves.toEqual(asset);
    });
  });
});
