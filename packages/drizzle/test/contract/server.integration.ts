import { SpindleErrorCode as ServiceErrorCode } from "@softzweig/spindle-core/result";
import { Service, type ServiceContext, ServiceError } from "@softzweig/spindle-core/service";
import type { TransactionalContext } from "@softzweig/spindle-core/transactional";
import { createSuitcaseServer, type ServerAdapters, Suitcase } from "@softzweig/suitcase-server";
import { createMemoryBucketConfig } from "@softzweig/suitcase-server/memory";
import type { SuitcaseRepositories } from "@softzweig/suitcase-server/repository";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { newResource } from "../support/fixtures.js";

const UPLOAD_BUCKET = "upload";
const ASSET_BUCKET = "assets";
/** Storage names deliberately differ from the definition keys, as a real deployment's do. */
const UPLOAD_STORAGE = "suitcase-test-upload";
const ASSET_STORAGE = "suitcase-test-assets";

/** The context a caller opens a transaction from, before its runner binds it. */
const transactionSource: TransactionalContext = { isInTransaction: false };

/** What the client claims about the file; every test uploads the same one. */
const claims = {
  hashAlgorithm: "sha256",
  hashHex: "a".repeat(64),
  size: 4,
  mimeType: "image/png",
} as const;

/** Lets one test refuse the upload from the kind's owner authorizer. */
let authorizeUpload = true;

/** The resources whose kind finalizer ran. */
let finalized: string[] = [];

/**
 * A definition with a single uploadable kind. Storage is in memory on purpose: the database is
 * what these tests exercise, and the buckets are the definition's own business.
 */
const definition = Suitcase.withBuckets({
  [UPLOAD_BUCKET]: createMemoryBucketConfig(UPLOAD_STORAGE),
  [ASSET_BUCKET]: createMemoryBucketConfig(ASSET_STORAGE),
}).withResources(({ owner, read, resource }) => {
  const user = owner({
    schema: z.object({ userId: z.string() }),
    authorize: () => authorizeUpload,
  });

  return {
    userAvatar: resource("userAvatar", {
      bucket: ASSET_BUCKET,
      owner: user,
      read: read({ expose: () => true }),
      upload: user.upload({
        mimeTypes: [claims.mimeType],
        ownedBy: () => ({ userId: "u_1" }),
        finalize: ({ resource }) => {
          finalized.push(resource.id);
        },
      }),
    }),
  };
});

const createServer = async (adapters: ServerAdapters) =>
  await createSuitcaseServer(definition, adapters);

export type TestServer = {
  /** What the server was handed; the assertions read through the same repositories. */
  readonly adapters: ServerAdapters;
  reset(): Promise<void>;
  close(): Promise<void>;
};

/** What every dialect must give a Suitcase server, run against a real database. */
export const describeServer = (name: string, create: () => Promise<TestServer>) => {
  describe(name, () => {
    let connection: TestServer;
    let server: Awaited<ReturnType<typeof createServer>>;
    let repositories: SuitcaseRepositories;

    beforeAll(async () => {
      connection = await create();
      repositories = connection.adapters.repositories;
      server = await createServer(connection.adapters);
    });

    afterAll(() => connection.close());

    beforeEach(async () => {
      await connection.reset();
      authorizeUpload = true;
      finalized = [];
    });

    const startUpload = () =>
      server.uploads
        .initialize({
          kind: "userAvatar",
          claims: { ...claims, fileName: "cat.png" },
          execution: { buckets: definition.buckets },
        })
        .unwrap();

    /** The object a client stored for the session it was handed. */
    const givenUploadedObject = (uploadId: string) =>
      definition.buckets[UPLOAD_BUCKET].storage.put({
        key: `uploads/${uploadId}`,
        body: new Uint8Array(claims.size),
        contentType: claims.mimeType,
        checksum: { hashAlgorithm: claims.hashAlgorithm, hashHex: claims.hashHex },
      });

    /** Uploads and finalizes a file, returning the resource it produced and its asset. */
    const givenCompletedUpload = async () => {
      const started = await startUpload();
      await givenUploadedObject(started.upload.id);
      const finished = await server.uploads
        .finalize({
          execution: { buckets: definition.buckets },
          uploadId: started.upload.id,
        })
        .unwrap();
      const asset = await repositories.assets.findById(finished.resource.assetId);
      if (!asset) throw new Error("the upload did not produce an asset");

      return { resource: finished.resource, asset };
    };

    it("opens a session through the server's own services", async () => {
      const started = await startUpload();

      await expect(repositories.uploadSessions.findById(started.upload.id)).resolves.toMatchObject({
        kind: "userAvatar",
        status: "pending",
        owner: { userId: "u_1" },
        fileName: "cat.png",
      });
    });

    it("only accepts the kinds the definition declares", () => {
      // A compile-time assertion: the server keeps the definition's kinds, so this fails to build.
      const start = (kind: string) =>
        server.uploads.initialize({
          // @ts-expect-error - this definition declares only `userAvatar`
          kind,
          claims: { ...claims, fileName: "cat.png" },
          execution: { buckets: definition.buckets },
        });

      expect(start).toBeTypeOf("function");
    });

    it("rolls the session back when the kind refuses the upload", async () => {
      authorizeUpload = false;

      await expect(startUpload()).rejects.toMatchObject({ code: ServiceErrorCode.FORBIDDEN });

      // A write on the root connection would survive the denial; a transactional one must not.
      await expect(repositories.uploadSessions.findMany({})).resolves.toHaveLength(0);
    });

    it("finalizes an upload into a resource", async () => {
      const started = await startUpload();
      await givenUploadedObject(started.upload.id);

      await server.uploads
        .finalize({
          execution: { buckets: definition.buckets },
          uploadId: started.upload.id,
        })
        .unwrap();

      const [asset] = await repositories.assets.findMany({});
      expect(asset).toMatchObject({ ...claims, bucket: ASSET_BUCKET });

      const [resource] = await repositories.resources.findMany({});
      expect(resource).toMatchObject({ assetId: asset?.id, kind: "userAvatar" });

      await expect(repositories.uploadSessions.findById(started.upload.id)).resolves.toMatchObject({
        status: "completed",
        resourceId: resource?.id,
      });
      expect(finalized).toEqual([resource?.id]);
    });

    it("finalizes a reused upload onto the existing resource", async () => {
      const first = await startUpload();
      await givenUploadedObject(first.upload.id);
      const finished = await server.uploads
        .finalize({
          execution: { buckets: definition.buckets },
          uploadId: first.upload.id,
        })
        .unwrap();

      const reused = await startUpload();
      expect(reused).toMatchObject({ reused: true, candidate: finished.resource });
      expect(reused).not.toHaveProperty("target");
      await expect(repositories.uploadSessions.findById(reused.upload.id)).resolves.toMatchObject({
        status: "pending",
        resourceId: null,
        deduplicated: true,
      });

      // No object was stored for the reused session; finalize still attaches and runs the hook.
      const finalizedResult = await server.uploads
        .finalize({
          execution: { buckets: definition.buckets },
          uploadId: reused.upload.id,
        })
        .unwrap();

      expect(finalizedResult.resource.id).toBe(finished.resource.id);
      // Both the original upload and the reused finalize ran the kind finalizer.
      expect(finalized).toEqual([finished.resource.id, finished.resource.id]);
      await expect(repositories.resources.findMany({})).resolves.toHaveLength(1);
      await expect(repositories.uploadSessions.findById(reused.upload.id)).resolves.toMatchObject({
        status: "completed",
        resourceId: finished.resource.id,
      });
    });

    it("attaches a new matching candidate when the original resource is replaced", async () => {
      // The first upload stores the asset and its resource, which becomes the reuse candidate.
      const first = await startUpload();
      await givenUploadedObject(first.upload.id);
      const finished = await server.uploads
        .finalize({
          execution: { buckets: definition.buckets },
          uploadId: first.upload.id,
        })
        .unwrap();

      // A second session sees the stored bytes and is deduplicated against that resource.
      const reused = await startUpload();
      expect(reused).toMatchObject({ reused: true, candidate: finished.resource });

      // Before finalize, the candidate is removed and another matching resource replaces it.
      await repositories.resources.delete([finished.resource.id]);
      const replacement = await repositories.resources.insert(
        newResource({ assetId: finished.resource.assetId }),
      );

      // Finalize re-runs deduplication and attaches the replacement without needing uploaded bytes.
      const finalizedResult = await server.uploads
        .finalize({
          execution: { buckets: definition.buckets },
          uploadId: reused.upload.id,
        })
        .unwrap();

      expect(finalizedResult.resource.id).toBe(replacement.id);
      expect(finalized).toEqual([finished.resource.id, replacement.id]);
      await expect(repositories.resources.findMany({})).resolves.toMatchObject([
        { id: replacement.id },
      ]);
      await expect(repositories.uploadSessions.findById(reused.upload.id)).resolves.toMatchObject({
        status: "completed",
        resourceId: replacement.id,
        deduplicated: true,
      });
    });

    it("fails retryably when a reused candidate disappears before finalize", async () => {
      const first = await startUpload();
      await givenUploadedObject(first.upload.id);
      const finished = await server.uploads
        .finalize({
          execution: { buckets: definition.buckets },
          uploadId: first.upload.id,
        })
        .unwrap();

      const reused = await startUpload();
      await repositories.resources.delete([finished.resource.id]);

      await expect(
        server.uploads
          .finalize({
            execution: { buckets: definition.buckets },
            uploadId: reused.upload.id,
          })
          .unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.PRECONDITION_FAILED,
        message: "Upload reuse candidate is no longer available",
      });

      // Only the initial upload ran the finalizer; the failed reused finalize did not.
      expect(finalized).toEqual([finished.resource.id]);
      await expect(repositories.resources.findMany({})).resolves.toHaveLength(0);
      await expect(repositories.uploadSessions.findById(reused.upload.id)).resolves.toMatchObject({
        status: "pending",
        resourceId: null,
        deduplicated: true,
      });
    });

    it("rolls an operation back with the transaction the caller opened", async () => {
      const { resource, asset } = await givenCompletedUpload();

      await expect(
        connection.adapters.transaction(transactionSource, async (tx) => {
          await server
            .withTransaction(tx)
            .forExecution({ buckets: definition.buckets })
            .resources.delete({ resourceId: resource.id })
            .unwrap();

          throw new Error("rollback");
        }),
      ).rejects.toThrow("rollback");

      await expect(repositories.resources.findById(resource.id)).resolves.toMatchObject({
        id: resource.id,
      });
      await expect(repositories.assets.findById(asset.id)).resolves.toMatchObject({
        status: "active",
      });
    });

    it("commits an operation with the transaction the caller opened", async () => {
      const { resource, asset } = await givenCompletedUpload();

      await connection.adapters.transaction(transactionSource, async (tx) => {
        await server
          .withTransaction(tx)
          .forExecution({ buckets: definition.buckets })
          .resources.delete({ resourceId: resource.id })
          .unwrap();
      });

      await expect(repositories.resources.findById(resource.id)).resolves.toBeNull();
      await expect(repositories.assets.findById(asset.id)).resolves.toMatchObject({
        status: "deleted",
      });
    });

    it("joins the transaction of a Spindle service context automatically", async () => {
      const { resource, asset } = await givenCompletedUpload();

      type Context = ServiceContext<{ readonly suitcase: typeof server }>;

      class SuitcaseCaller extends Service<Context> {
        deleteThenRollback(resourceId: string) {
          return this.prepareTransaction(async (ctx) => {
            await ctx.suitcase
              .forExecution({ buckets: definition.buckets })
              .resources.delete({ resourceId })
              .unwrap();

            throw ServiceError.preconditionFailed("rollback");
          });
        }
      }

      const caller = new SuitcaseCaller(
        { isInTransaction: false, suitcase: server },
        connection.adapters.transaction,
      );

      await expect(caller.deleteThenRollback(resource.id).unwrap()).rejects.toThrow("rollback");

      await expect(repositories.resources.findById(resource.id)).resolves.toMatchObject({
        id: resource.id,
      });
      await expect(repositories.assets.findById(asset.id)).resolves.toMatchObject({
        status: "active",
      });
    });
  });
};
