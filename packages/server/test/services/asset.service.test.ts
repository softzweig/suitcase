import { SpindleErrorCode as ServiceErrorCode } from "@softzweig/spindle-core/result";
import type { Asset } from "@softzweig/suitcase-core";
import { AssetStatus } from "@softzweig/suitcase-core";
import { createNoopJobQueue, type JobQueue } from "@softzweig/suitcase-job-queue";
import { describe, expect, it, vi } from "vitest";
import type { SuitcaseJobs } from "../../src/jobs.js";
import {
  createMemoryBucketConfig,
  createMemoryRepositories,
  MemoryBucket,
} from "../../src/memory/index.js";
import { AssetService, type AssetServiceContext } from "../../src/services/asset.service.js";
import { toServiceFailure } from "../../src/services/service.result.js";
import { BucketAccessPolicy } from "../../src/storage/storage.access-policy.js";
import { StorageError, StorageErrorCode } from "../../src/storage/storage.errors.js";
import type { PutObjectInput } from "../../src/storage/storage.operations.js";
import type { Definition } from "../../src/suitcase.js";

const UPLOAD_BUCKET = "upload";
const ASSET_BUCKET = "assets";
/** Storage names deliberately differ from the definition keys, as a real deployment's do. */
const UPLOAD_STORAGE = "suitcase-test-upload";
const ASSET_STORAGE = "suitcase-test-assets";
const UPLOAD_KEY = "uploads/pending.png";
const DESTINATION_KEY = "assets/cat.png";

/** The claims a client makes when it opens an upload session. */
const claims = {
  hashAlgorithm: "sha256",
  hashHex: "a".repeat(64),
  size: 3,
  mimeType: "image/png",
} as const;

const createBuckets = () => ({
  [UPLOAD_BUCKET]: createMemoryBucketConfig(UPLOAD_STORAGE),
  [ASSET_BUCKET]: createMemoryBucketConfig(ASSET_STORAGE),
});

/** A bucket whose removals always fail, so the ordering of a delete is observable. */
class UnavailableBucket extends MemoryBucket {
  override async remove(): Promise<void> {
    throw new StorageError(StorageErrorCode.UNAVAILABLE, "backend unavailable");
  }
}

/** A queue that records what it was asked to run, in order, and runs nothing. */
const recordingJobs = () => {
  const enqueued: { name: string; payload: unknown }[] = [];

  const queue: JobQueue<SuitcaseJobs> = {
    ...createNoopJobQueue<SuitcaseJobs>(),
    enqueue: async (name, payload) => void enqueued.push({ name, payload }),
  };

  return { enqueued, queue };
};

/** A service on a fresh in-memory backend, plus the buckets and rows it acts on. */
const givenService = async (buckets = createBuckets()) => {
  const { assets, resources, uploadSessions, transaction } = createMemoryRepositories();
  const repositories = {
    assetRepo: assets,
    resourceRepo: resources,
    uploadSessionRepo: uploadSessions,
  };

  const definition: Definition = { buckets, resources: {} };
  const jobs = recordingJobs();
  const service = new AssetService<AssetServiceContext>(
    {
      ...repositories,
      definition,
      jobs: jobs.queue,
      isInTransaction: false,
      toServiceFailure,
    },
    transaction,
  );

  return { service, buckets, repositories, jobs };
};

/** Uploads the object the client stored, with metadata that matches `claims`. */
const givenUploadedObject = (
  buckets: ReturnType<typeof createBuckets>,
  overrides: Partial<PutObjectInput> = {},
) =>
  buckets[UPLOAD_BUCKET].storage.put({
    key: UPLOAD_KEY,
    body: new Uint8Array(claims.size),
    contentType: claims.mimeType,
    checksum: { hashAlgorithm: claims.hashAlgorithm, hashHex: claims.hashHex },
    ...overrides,
  });

/** An asset row plus the object it points at, so it can be deduplicated against. */
const givenAsset = async (
  repositories: Awaited<ReturnType<typeof givenService>>["repositories"],
  buckets: ReturnType<typeof createBuckets>,
  overrides: Partial<Asset> = {},
) => {
  const asset = await repositories.assetRepo.insert({
    status: AssetStatus.ACTIVE,
    deletedAt: null,
    bucket: ASSET_BUCKET,
    key: `assets/${crypto.randomUUID()}`,
    createdAt: new Date().toISOString(),
    updatedAt: null,
    ...claims,
    ...overrides,
  });

  buckets[ASSET_BUCKET].storage.put({
    key: asset.key,
    body: new Uint8Array(asset.size),
    contentType: asset.mimeType,
    checksum: { hashAlgorithm: asset.hashAlgorithm, hashHex: asset.hashHex },
  });

  return asset;
};

const givenResource = (
  repositories: Awaited<ReturnType<typeof givenService>>["repositories"],
  assetId: string,
) =>
  repositories.resourceRepo.insert({
    assetId,
    owner: { userId: "u_1" },
    kind: "userAvatar",
    label: null,
    fileName: "cat.png",
    metadata: null,
    createdAt: new Date().toISOString(),
    updatedAt: null,
  });

describe("AssetService", () => {
  describe("verifyUploadClaims", () => {
    it("returns the stored object when every claim matches", async () => {
      const { service, buckets } = await givenService();
      await givenUploadedObject(buckets);

      await expect(
        service.verifyUploadClaims({ uploadKey: UPLOAD_KEY, ...claims }).unwrap(),
      ).resolves.toMatchObject({
        key: UPLOAD_KEY,
        size: claims.size,
        contentType: claims.mimeType,
      });
    });

    it("reports a missing object as not found", async () => {
      const { service } = await givenService();

      await expect(
        service.verifyUploadClaims({ uploadKey: UPLOAD_KEY, ...claims }).unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.NOT_FOUND,
        details: { objectKey: UPLOAD_KEY },
      });
    });

    it("accepts storage that reports no checksum", async () => {
      const { service, buckets } = await givenService();
      await givenUploadedObject(buckets, { checksum: undefined });

      await expect(
        service.verifyUploadClaims({ uploadKey: UPLOAD_KEY, ...claims }).unwrap(),
      ).resolves.toMatchObject({ key: UPLOAD_KEY });
    });

    const mismatches: ReadonlyArray<{
      claim: string;
      stored: Partial<PutObjectInput>;
      message: string;
    }> = [
      {
        claim: "size",
        stored: { body: new Uint8Array(claims.size + 1) },
        message: "Object size mismatch",
      },
      {
        claim: "mimeType",
        stored: { contentType: "image/jpeg" },
        message: "Object mimeType mismatch",
      },
      {
        claim: "checksum algorithm",
        stored: { checksum: { hashAlgorithm: "sha512", hashHex: claims.hashHex } },
        message: "Object checksum hashAlgorithm mismatch",
      },
      {
        claim: "checksum value",
        stored: { checksum: { hashAlgorithm: "sha256", hashHex: "b".repeat(64) } },
        message: "Object checksum hashHex mismatch",
      },
    ];

    it.for(mismatches)("rejects a mismatched $claim", async ({ stored, message }) => {
      const { service, buckets } = await givenService();
      await givenUploadedObject(buckets, stored);

      await expect(
        service.verifyUploadClaims({ uploadKey: UPLOAD_KEY, ...claims }).unwrap(),
      ).rejects.toMatchObject({ code: ServiceErrorCode.PRECONDITION_FAILED, message });
    });
  });

  describe("markDeleted", () => {
    it("marks an active asset and keeps the first timestamp on a repeat", async () => {
      const { service, buckets, repositories, jobs } = await givenService();
      const asset = await givenAsset(repositories, buckets);

      const result = await service.markDeleted({ assetId: asset.id }).unwrap();

      expect(result).toMatchObject({
        marked: true,
        asset: { status: AssetStatus.DELETED, deletedAt: expect.any(String) },
      });
      await expect(service.markDeleted({ assetId: asset.id }).unwrap()).resolves.toEqual({
        marked: false,
        reason: "inactive",
      });
      await expect(repositories.assetRepo.findById(asset.id)).resolves.toMatchObject({
        status: AssetStatus.DELETED,
      });

      // The purge is queued once, by the mark that took effect.
      expect(jobs.enqueued).toEqual([{ name: "assets.purge", payload: { assetId: asset.id } }]);
    });

    it("reports the resources still pointing at it", async () => {
      const { service, buckets, repositories, jobs } = await givenService();
      const asset = await givenAsset(repositories, buckets);
      await givenResource(repositories, asset.id);

      await expect(service.markDeleted({ assetId: asset.id }).unwrap()).resolves.toEqual({
        marked: false,
        reason: "referenced",
      });
      await expect(repositories.assetRepo.findById(asset.id)).resolves.toEqual(asset);
      expect(jobs.enqueued).toEqual([]);
    });

    it("refuses to mark inside someone else's transaction", async () => {
      const { service, jobs } = await givenService();

      // Its own transaction is what keeps the purge from running against an uncommitted mark.
      await expect(
        service.transaction(async function () {
          return this.markDeleted({ assetId: crypto.randomUUID() }).unwrap();
        }),
      ).rejects.toMatchObject({ code: ServiceErrorCode.PRECONDITION_FAILED });

      expect(jobs.enqueued).toEqual([]);
    });

    it("leaves an unknown asset alone", async () => {
      const { service, repositories, jobs } = await givenService();

      await expect(service.markDeleted({ assetId: crypto.randomUUID() }).unwrap()).resolves.toEqual(
        { marked: false, reason: "inactive" },
      );
      await expect(repositories.assetRepo.findMany({})).resolves.toEqual([]);
      expect(jobs.enqueued).toEqual([]);
    });
  });

  describe("purge", () => {
    /** An asset row that has already been marked, with its object still stored. */
    const givenMarkedAsset = (
      repositories: Awaited<ReturnType<typeof givenService>>["repositories"],
      buckets: ReturnType<typeof createBuckets>,
    ) =>
      givenAsset(repositories, buckets, {
        status: AssetStatus.DELETED,
        deletedAt: new Date().toISOString(),
      });

    it("removes the bytes and the row of a marked asset", async () => {
      const { service, buckets, repositories } = await givenService();
      const asset = await givenMarkedAsset(repositories, buckets);

      await expect(service.purge({ assetId: asset.id }).unwrap()).resolves.toMatchObject({
        purged: true,
      });

      await expect(buckets[ASSET_BUCKET].storage.head(asset.key)).resolves.toBeNull();
      await expect(repositories.assetRepo.findById(asset.id)).resolves.toBeNull();
    });

    it("keeps the bytes while a resource still points at the asset", async () => {
      const { service, buckets, repositories } = await givenService();
      const asset = await givenMarkedAsset(repositories, buckets);
      await givenResource(repositories, asset.id);

      await expect(service.purge({ assetId: asset.id }).unwrap()).resolves.toEqual({
        purged: false,
        reason: "referenced",
      });

      await expect(buckets[ASSET_BUCKET].storage.head(asset.key)).resolves.not.toBeNull();
      // The claim is handed back, so the job that runs once the last resource goes can take it.
      await expect(repositories.assetRepo.findById(asset.id)).resolves.toEqual({
        ...asset,
        updatedAt: expect.any(String),
      });
    });

    it("finishes a purge a crashed run left claimed", async () => {
      const { service, buckets, repositories } = await givenService();
      const claimed = await givenAsset(repositories, buckets, {
        status: AssetStatus.PURGING,
        deletedAt: new Date().toISOString(),
      });

      await expect(service.purge({ assetId: claimed.id }).unwrap()).resolves.toEqual({
        purged: true,
        asset: { ...claimed, updatedAt: expect.any(String) },
      });

      await expect(buckets[ASSET_BUCKET].storage.head(claimed.key)).resolves.toBeNull();
      await expect(repositories.assetRepo.findById(claimed.id)).resolves.toBeNull();
    });

    it("removes what is left when a claimed asset has already lost its bytes", async () => {
      const { service, repositories } = await givenService();
      const claimed = await repositories.assetRepo.insert({
        status: AssetStatus.PURGING,
        deletedAt: new Date().toISOString(),
        bucket: ASSET_BUCKET,
        key: "assets/gone.png",
        createdAt: new Date().toISOString(),
        updatedAt: null,
        ...claims,
      });

      await expect(service.purge({ assetId: claimed.id }).unwrap()).resolves.toMatchObject({
        purged: true,
      });
      await expect(repositories.assetRepo.findById(claimed.id)).resolves.toBeNull();
    });

    it("keeps the claim when the bytes cannot be removed", async () => {
      const buckets = createBuckets();
      buckets[ASSET_BUCKET] = {
        ...buckets[ASSET_BUCKET],
        storage: new UnavailableBucket(ASSET_STORAGE),
      };

      const { service, repositories } = await givenService(buckets);
      const asset = await givenMarkedAsset(repositories, buckets);

      await expect(service.purge({ assetId: asset.id }).unwrap()).rejects.toMatchObject({
        code: ServiceErrorCode.UNAVAILABLE,
        details: { type: "storageError", code: StorageErrorCode.UNAVAILABLE },
      });

      // The claim stays, which is what lets the retry take the asset again.
      await expect(repositories.assetRepo.findById(asset.id)).resolves.toEqual({
        ...asset,
        status: AssetStatus.PURGING,
        updatedAt: expect.any(String),
      });
    });

    it("leaves an asset that was revived alone", async () => {
      const { service, buckets, repositories } = await givenService();
      const asset = await givenAsset(repositories, buckets);

      await expect(service.purge({ assetId: asset.id }).unwrap()).resolves.toEqual({
        purged: false,
        reason: "inactive",
      });

      await expect(buckets[ASSET_BUCKET].storage.head(asset.key)).resolves.not.toBeNull();
      await expect(repositories.assetRepo.findById(asset.id)).resolves.toEqual(asset);
    });

    it("has nothing to do for an unknown asset", async () => {
      await expect(
        (await givenService()).service.purge({ assetId: crypto.randomUUID() }).unwrap(),
      ).resolves.toEqual({ purged: false, reason: "missing" });
    });
  });

  describe("forceDelete", () => {
    it("removes the object, the resources and the asset", async () => {
      const { service, buckets, repositories } = await givenService();
      const asset = await givenAsset(repositories, buckets);
      await givenResource(repositories, asset.id);

      await expect(service.forceDelete({ assetId: asset.id }).unwrap()).resolves.toBeUndefined();

      await expect(buckets[ASSET_BUCKET].storage.head(asset.key)).resolves.toBeNull();
      await expect(repositories.assetRepo.findById(asset.id)).resolves.toBeNull();
      await expect(repositories.resourceRepo.findMany({ assetId: asset.id })).resolves.toEqual([]);
    });

    it("reports an unknown asset as not found", async () => {
      const assetId = crypto.randomUUID();

      await expect(
        (await givenService()).service.forceDelete({ assetId }).unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.NOT_FOUND,
        details: { assetId },
      });
    });

    it("leaves the rows untouched when the object cannot be removed", async () => {
      const buckets = createBuckets();
      buckets[ASSET_BUCKET] = {
        ...buckets[ASSET_BUCKET],
        storage: new UnavailableBucket(ASSET_STORAGE),
      };

      const { service, repositories } = await givenService(buckets);

      const asset = await givenAsset(repositories, buckets);
      const resource = await givenResource(repositories, asset.id);

      await expect(service.forceDelete({ assetId: asset.id }).unwrap()).rejects.toMatchObject({
        code: ServiceErrorCode.UNAVAILABLE,
        details: { type: "storageError", code: StorageErrorCode.UNAVAILABLE },
      });

      // The object is deleted before any row, so a failed delete is safe to retry.
      await expect(repositories.assetRepo.findById(asset.id)).resolves.toEqual(asset);
      await expect(repositories.resourceRepo.findById(resource.id)).resolves.toEqual(resource);
    });
  });

  describe("promote", () => {
    /** Promotes the uploaded object into the asset bucket, under {@link DESTINATION_KEY}. */
    const givenPromotion = (
      service: AssetService<AssetServiceContext>,
      overrides: Readonly<{
        destinationBucket?: string;
        destinationKey?: string | (() => string | Promise<string>);
      }> = {},
    ) =>
      service.promote({
        uploadKey: UPLOAD_KEY,
        destinationBucket: ASSET_BUCKET,
        destinationKey: DESTINATION_KEY,
        ...claims,
        ...overrides,
      });

    it("copies the upload into the destination bucket and records the asset", async () => {
      const { service, buckets, repositories } = await givenService();
      await givenUploadedObject(buckets);

      const asset = await givenPromotion(service).unwrap();

      expect(asset).toMatchObject({ bucket: ASSET_BUCKET, key: DESTINATION_KEY, ...claims });
      await expect(buckets[ASSET_BUCKET].storage.head(DESTINATION_KEY)).resolves.not.toBeNull();
      await expect(repositories.assetRepo.findById(asset.id)).resolves.toEqual(asset);
    });

    it("resolves a destination key factory only when it copies a new asset", async () => {
      const { service, buckets } = await givenService();
      await givenUploadedObject(buckets);
      const createKey = vi.fn(() => DESTINATION_KEY);

      const asset = await givenPromotion(service, { destinationKey: createKey }).unwrap();

      expect(createKey).toHaveBeenCalledTimes(1);
      expect(asset).toMatchObject({ bucket: ASSET_BUCKET, key: DESTINATION_KEY });
      await expect(buckets[ASSET_BUCKET].storage.head(DESTINATION_KEY)).resolves.not.toBeNull();
    });

    it("does not call a destination key factory for an asset it already stores", async () => {
      const { service, buckets, repositories } = await givenService();
      await givenUploadedObject(buckets);
      const existing = await givenAsset(repositories, buckets);
      const createKey = vi.fn(() => DESTINATION_KEY);

      const asset = await givenPromotion(service, { destinationKey: createKey }).unwrap();

      expect(createKey).not.toHaveBeenCalled();
      expect(asset).toEqual(existing);
      await expect(buckets[ASSET_BUCKET].storage.head(DESTINATION_KEY)).resolves.toBeNull();
    });

    it("returns the existing asset instead of copying a duplicate", async () => {
      const { service, buckets, repositories } = await givenService();
      await givenUploadedObject(buckets);
      const existing = await givenAsset(repositories, buckets);

      const asset = await givenPromotion(service).unwrap();

      expect(asset).toEqual(existing);
      await expect(buckets[ASSET_BUCKET].storage.head(DESTINATION_KEY)).resolves.toBeNull();
      await expect(
        repositories.assetRepo.findMany({ hashHex: claims.hashHex }),
      ).resolves.toHaveLength(1);
    });

    it("revives a marked asset instead of recording a second row", async () => {
      const { service, buckets, repositories } = await givenService();
      await givenUploadedObject(buckets);
      const marked = await givenAsset(repositories, buckets, {
        status: AssetStatus.DELETED,
        deletedAt: new Date().toISOString(),
      });

      const asset = await givenPromotion(service).unwrap();

      expect(asset).toEqual({
        ...marked,
        status: AssetStatus.ACTIVE,
        deletedAt: null,
        updatedAt: expect.any(String),
      });
      await expect(repositories.assetRepo.findMany({ hashHex: claims.hashHex })).resolves.toEqual([
        asset,
      ]);
    });

    it("keeps it marked when the bytes are already gone", async () => {
      const { service, repositories } = await givenService();
      const deletedAt = new Date().toISOString();
      const marked = await repositories.assetRepo.insert({
        status: AssetStatus.DELETED,
        deletedAt,
        bucket: ASSET_BUCKET,
        key: "assets/gone.png",
        createdAt: new Date().toISOString(),
        updatedAt: null,
        ...claims,
      });

      await expect(service.revive(marked).unwrap()).rejects.toMatchObject({
        code: ServiceErrorCode.PRECONDITION_FAILED,
      });
      await expect(repositories.assetRepo.findById(marked.id)).resolves.toEqual({
        ...marked,
        updatedAt: expect.any(String),
      });
    });

    it("refuses to revive an asset a purge claimed", async () => {
      const { service, repositories } = await givenService();
      const claimed = await repositories.assetRepo.insert({
        status: AssetStatus.PURGING,
        deletedAt: new Date().toISOString(),
        bucket: ASSET_BUCKET,
        key: "assets/claimed.png",
        createdAt: new Date().toISOString(),
        updatedAt: null,
        ...claims,
      });

      await expect(service.revive(claimed).unwrap()).rejects.toMatchObject({
        code: ServiceErrorCode.PRECONDITION_FAILED,
        details: { assetId: claimed.id, status: AssetStatus.PURGING },
      });
      await expect(repositories.assetRepo.findById(claimed.id)).resolves.toEqual(claimed);
    });

    it("revives a deleted asset when the same bytes are uploaded again", async () => {
      const { service, buckets, repositories } = await givenService();
      await givenUploadedObject(buckets);
      const promoted = await givenPromotion(service).unwrap();
      await service.markDeleted({ assetId: promoted.id }).unwrap();

      await givenUploadedObject(buckets);
      const revived = await givenPromotion(service).unwrap();

      expect(revived).toMatchObject({
        id: promoted.id,
        status: AssetStatus.ACTIVE,
        deletedAt: null,
      });
      await expect(
        repositories.assetRepo.findMany({ hashHex: claims.hashHex }),
      ).resolves.toHaveLength(1);
    });

    it("refuses a duplicate a purge already claimed", async () => {
      const { service, buckets, repositories } = await givenService();
      await givenUploadedObject(buckets);
      await givenAsset(repositories, buckets, {
        status: AssetStatus.PURGING,
        deletedAt: new Date().toISOString(),
      });

      await expect(givenPromotion(service).unwrap()).rejects.toMatchObject({
        code: ServiceErrorCode.PRECONDITION_FAILED,
      });

      // Nothing was copied into the bucket the purge is emptying.
      await expect(buckets[ASSET_BUCKET].storage.head(DESTINATION_KEY)).resolves.toBeNull();
    });

    it("restores the object when a duplicate row has lost it", async () => {
      const { service, buckets, repositories } = await givenService();
      await givenUploadedObject(buckets);

      // A row whose object is gone, keeping its own content type on the record.
      const stale = await repositories.assetRepo.insert({
        status: AssetStatus.ACTIVE,
        deletedAt: null,
        bucket: ASSET_BUCKET,
        key: "assets/gone.png",
        createdAt: new Date().toISOString(),
        updatedAt: null,
        ...claims,
        mimeType: "image/jpeg",
      });

      await expect(givenPromotion(service).unwrap()).resolves.toEqual(stale);

      // The upload went back where the row points, with the row's metadata, and
      // no second row was created.
      await expect(buckets[ASSET_BUCKET].storage.head(stale.key)).resolves.toMatchObject({
        contentType: "image/jpeg",
      });
      await expect(buckets[ASSET_BUCKET].storage.head(DESTINATION_KEY)).resolves.toBeNull();
      await expect(
        repositories.assetRepo.findMany({ hashHex: claims.hashHex }),
      ).resolves.toHaveLength(1);
    });

    it("refuses an upload whose claims do not match", async () => {
      const { service, buckets, repositories } = await givenService();
      await givenUploadedObject(buckets, { body: new Uint8Array(claims.size + 1) });

      await expect(givenPromotion(service).unwrap()).rejects.toMatchObject({
        code: ServiceErrorCode.PRECONDITION_FAILED,
        message: "Object size mismatch",
      });

      await expect(buckets[ASSET_BUCKET].storage.head(DESTINATION_KEY)).resolves.toBeNull();
      await expect(repositories.assetRepo.findMany({ hashHex: claims.hashHex })).resolves.toEqual(
        [],
      );
    });

    it("refuses an unknown destination bucket", async () => {
      const { service } = await givenService();

      await expect(
        givenPromotion(service, { destinationBucket: "nowhere" }).unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.PRECONDITION_FAILED,
        message: "Bucket not found",
        details: { key: "nowhere" },
      });
    });
  });

  describe("createUploadUrl", () => {
    it("issues the url from the upload bucket, pinned to the claims", async () => {
      const { service } = await givenService();

      const request = await service
        .createUploadUrl({ uploadKey: UPLOAD_KEY, expiresInSeconds: 60, ...claims })
        .unwrap();

      expect(request).toMatchObject({
        url: `memory://${UPLOAD_STORAGE}/${UPLOAD_KEY}`,
        method: "PUT",
        headers: { "content-type": claims.mimeType },
      });
      expect(Date.parse(request.expiresAt)).toBeGreaterThan(Date.now());
    });

    it("issues a url the client can redeem into the upload bucket", async () => {
      const { service, buckets } = await givenService();

      const request = await service
        .createUploadUrl({ uploadKey: UPLOAD_KEY, expiresInSeconds: 60, ...claims })
        .unwrap();

      await buckets[UPLOAD_BUCKET].storage.putPresigned(request, new Uint8Array(claims.size));

      await expect(buckets[UPLOAD_BUCKET].storage.head(UPLOAD_KEY)).resolves.toMatchObject({
        size: claims.size,
        contentType: claims.mimeType,
      });
    });
  });

  describe("createDownloadUrl", () => {
    /** The asset bucket kept public, for the access-policy cases. */
    const createPublicBuckets = () => ({
      [UPLOAD_BUCKET]: createMemoryBucketConfig(UPLOAD_STORAGE),
      [ASSET_BUCKET]: createMemoryBucketConfig(ASSET_STORAGE, {
        access: BucketAccessPolicy.PUBLIC,
      }),
    });

    /** Promotes the uploaded object, so the download reads the row finalize wrote. */
    const givenPromotedAsset = async (
      service: AssetService<AssetServiceContext>,
      buckets: ReturnType<typeof createBuckets>,
    ) => {
      await givenUploadedObject(buckets);
      return service
        .promote({
          uploadKey: UPLOAD_KEY,
          destinationBucket: ASSET_BUCKET,
          destinationKey: DESTINATION_KEY,
          ...claims,
        })
        .unwrap();
    };

    it("signs a download for an asset promoted into a private bucket", async () => {
      const { service, buckets } = await givenService();
      const asset = await givenPromotedAsset(service, buckets);

      const download = await service.createDownloadUrl({ asset, expiresInSeconds: 60 }).unwrap();

      expect(download).toMatchObject({
        type: "signed",
        url: `memory://${ASSET_STORAGE}/${DESTINATION_KEY}`,
        method: "GET",
      });
    });

    it("hands out a public url for an asset promoted into a public bucket", async () => {
      const { service, buckets } = await givenService(createPublicBuckets());
      const asset = await givenPromotedAsset(service, buckets);

      const download = await service.createDownloadUrl({ asset, expiresInSeconds: 60 }).unwrap();

      expect(download).toEqual({
        type: "public",
        url: `memory://${ASSET_STORAGE}/${DESTINATION_KEY}`,
      });
    });

    it("signs a url for a private bucket", async () => {
      const { service, buckets, repositories } = await givenService();
      const asset = await givenAsset(repositories, buckets);

      const download = await service.createDownloadUrl({ asset, expiresInSeconds: 60 }).unwrap();
      if (download.type !== "signed") throw new Error("expected a signed url");

      expect(download).toMatchObject({
        url: `memory://${ASSET_STORAGE}/${asset.key}`,
        method: "GET",
      });
      expect(Date.parse(download.expiresAt)).toBeGreaterThan(Date.now());
    });

    it("hands out the public url of a public bucket", async () => {
      const { service, buckets, repositories } = await givenService(createPublicBuckets());
      const asset = await givenAsset(repositories, buckets);

      const download = await service.createDownloadUrl({ asset, expiresInSeconds: 60 }).unwrap();

      expect(download).toEqual({
        type: "public",
        url: `memory://${ASSET_STORAGE}/${asset.key}`,
      });
    });

    it("resolves the asset's key to its storage, not a key named after that storage", async () => {
      // `assets` maps to `acme-public`; the extra key named `acme-public` maps elsewhere, so a
      // storage-name lookup would hand out the wrong bucket.
      const buckets = {
        [UPLOAD_BUCKET]: createMemoryBucketConfig("acme-uploads"),
        [ASSET_BUCKET]: createMemoryBucketConfig("acme-public", {
          access: BucketAccessPolicy.PUBLIC,
        }),
        "acme-public": createMemoryBucketConfig("acme-shadow"),
      };
      const { service, repositories } = await givenService(buckets);
      const asset = await givenAsset(repositories, buckets);

      const download = await service.createDownloadUrl({ asset, expiresInSeconds: 60 }).unwrap();

      expect(download).toEqual({
        type: "public",
        url: `memory://acme-public/${asset.key}`,
      });
    });

    it("keeps each key's access policy when keys share one storage", async () => {
      const buckets = {
        [UPLOAD_BUCKET]: createMemoryBucketConfig(UPLOAD_STORAGE),
        [ASSET_BUCKET]: createMemoryBucketConfig(ASSET_STORAGE),
        "public-assets": createMemoryBucketConfig(ASSET_STORAGE, {
          access: BucketAccessPolicy.PUBLIC,
        }),
      };
      const { service, repositories } = await givenService(buckets);
      const privateAsset = await givenAsset(repositories, buckets);
      const publicAsset = await givenAsset(repositories, buckets, {
        id: crypto.randomUUID(),
        bucket: "public-assets",
      });

      await expect(
        service.createDownloadUrl({ asset: privateAsset, expiresInSeconds: 60 }).unwrap(),
      ).resolves.toMatchObject({
        type: "signed",
        url: `memory://${ASSET_STORAGE}/${privateAsset.key}`,
      });

      await expect(
        service.createDownloadUrl({ asset: publicAsset, expiresInSeconds: 60 }).unwrap(),
      ).resolves.toEqual({
        type: "public",
        url: `memory://${ASSET_STORAGE}/${publicAsset.key}`,
      });
    });

    it("falls back to signing when a public bucket offers no public url", async () => {
      class NoPublicUrlBucket extends MemoryBucket {
        override getPublicUrl(): null {
          return null;
        }
      }

      const { service, buckets, repositories } = await givenService({
        [UPLOAD_BUCKET]: createMemoryBucketConfig(UPLOAD_STORAGE),
        [ASSET_BUCKET]: {
          access: BucketAccessPolicy.PUBLIC,
          storage: new NoPublicUrlBucket(ASSET_STORAGE),
        },
      });
      const asset = await givenAsset(repositories, buckets);

      const download = await service.createDownloadUrl({ asset, expiresInSeconds: 60 }).unwrap();

      expect(download).toMatchObject({ type: "signed", method: "GET" });
    });

    it("issues a signed url the bucket can serve", async () => {
      const { service, buckets, repositories } = await givenService();
      const asset = await givenAsset(repositories, buckets);

      const download = await service.createDownloadUrl({ asset, expiresInSeconds: 60 }).unwrap();
      if (download.type !== "signed") throw new Error("expected a signed url");

      await expect(
        buckets[ASSET_BUCKET].storage.getPresigned({
          url: download.url,
          method: "GET",
          expiresAt: download.expiresAt,
        }),
      ).resolves.toMatchObject({ key: asset.key });
    });

    it("refuses a bucket it does not know", async () => {
      const { service, buckets, repositories } = await givenService();
      const asset = await givenAsset(repositories, buckets);

      await expect(
        service
          .createDownloadUrl({ asset: { ...asset, bucket: "nowhere" }, expiresInSeconds: 60 })
          .unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.PRECONDITION_FAILED,
        message: "Bucket not found",
        details: { key: "nowhere", knownBuckets: [UPLOAD_BUCKET, ASSET_BUCKET] },
      });
    });

    it("refuses an inherited object key instead of reading through the prototype", async () => {
      const { service, buckets, repositories } = await givenService();
      const asset = await givenAsset(repositories, buckets);

      await expect(
        service
          .createDownloadUrl({ asset: { ...asset, bucket: "toString" }, expiresInSeconds: 60 })
          .unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.PRECONDITION_FAILED,
        message: "Bucket not found",
        details: { key: "toString" },
      });
    });
  });
});
