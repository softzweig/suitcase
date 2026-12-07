import type { EntityInsert } from "@softzweig/spindle-core/repository";
import { SpindleErrorCode as ServiceErrorCode } from "@softzweig/spindle-core/result";
import { ServiceError } from "@softzweig/spindle-core/service";
import type { Asset, Resource } from "@softzweig/suitcase-core";
import { AssetStatus } from "@softzweig/suitcase-core";
import { createNoopJobQueue, type JobQueue } from "@softzweig/suitcase-job-queue";
import { beforeEach, describe, expect, it, test, vi } from "vitest";
import z from "zod";
import { ResourceAction, type ResourceReadAuthorization } from "../../src/authorizers.js";
import type { SuitcaseJobs } from "../../src/jobs.js";
import { createMemoryBucketConfig, createMemoryRepositories } from "../../src/memory/index.js";
import { AssetService, type AssetServiceContext } from "../../src/services/asset.service.js";
import { ResourceService, type ResourceUpdate } from "../../src/services/resource.service.js";
import { toServiceFailure } from "../../src/services/service.result.js";
import type { SuitcaseBuckets } from "../../src/storage/storage.buckets.js";
import {
  type Definition,
  type InferDefinitionExecutionContext,
  Suitcase,
} from "../../src/suitcase.js";

const UPLOAD_BUCKET = "upload";
const ASSET_BUCKET = "assets";
/** Storage names deliberately differ from the definition keys, as a real deployment's do. */
const UPLOAD_STORAGE = "suitcase-test-upload";
const ASSET_STORAGE = "suitcase-test-assets";
const NOW = "2026-11-14T10:00:00.000Z";

/**
 * Shared across calls: the in-memory repository compares object fields by
 * reference, so a duplicate lookup only matches the same owner value.
 */
const OWNER = { userId: "u_1" };

const ASSET: Asset = {
  id: crypto.randomUUID(),
  status: AssetStatus.ACTIVE,
  deletedAt: null,
  hashHex: "a".repeat(64),
  hashAlgorithm: "sha256",
  size: 42,
  mimeType: "image/png",
  bucket: ASSET_BUCKET,
  key: "assets/cat.png",
  createdAt: NOW,
  updatedAt: null,
};

const resourceData = (overrides: Partial<EntityInsert<Resource>> = {}): EntityInsert<Resource> => ({
  assetId: ASSET.id,
  kind: "userAvatar",
  owner: OWNER,
  label: null,
  fileName: "cat.png",
  metadata: null,
  createdAt: NOW,
  updatedAt: null,
  ...overrides,
});

/** A resource as it would be returned by a repository, without writing one. */
const resourceRow = (overrides: Partial<Resource> = {}): Resource => ({
  ...resourceData(),
  ...overrides,
  id: overrides.id ?? crypto.randomUUID(),
});

const withAsset = (resource: Resource): Resource & { asset: Asset } => ({
  ...resource,
  asset: ASSET,
});

/** The parts of an owner authorization these tests assert on. */
type OwnerCall = {
  action: string;
  resource?: Resource;
  newResource?: Resource;
  delta?: Partial<Resource>;
  execution?: unknown;
  owner?: unknown;
  transaction?: unknown;
};

/** The parts of an expose call these tests assert on. */
type ReadCall = {
  scope?: unknown;
  execution?: unknown;
  requested: readonly (Resource & { asset: Asset })[];
};

/** The parts of a claim verification these tests assert on. */
type VerifyCall = { claim?: unknown; execution?: unknown; transaction?: unknown };

const onOwnerAuthorize = vi.fn((_args: OwnerCall): boolean | string | undefined => undefined);
const onAvatarRead = vi.fn((_args: ReadCall): ResourceReadAuthorization => true);
const onDocumentRead = vi.fn((_args: ReadCall): ResourceReadAuthorization => true);
const onDocumentVerify = vi.fn((_args: VerifyCall) => _args.claim);
const onDocumentDecorate = vi.fn(({ metadata }: { metadata: { folder: string } | null }) => ({
  ...metadata,
  locked: true,
}));

const bucketConfigs = {
  [UPLOAD_BUCKET]: createMemoryBucketConfig(UPLOAD_STORAGE),
  [ASSET_BUCKET]: createMemoryBucketConfig(ASSET_STORAGE),
};

/** The kinds every definition here declares, on the buckets it is given. */
const givenDefinition = (buckets: SuitcaseBuckets): Definition =>
  Suitcase.withBuckets<SuitcaseBuckets>(buckets).withResources(({ owner, read, resource }) => {
    const user = owner({ schema: z.object({ userId: z.string() }), authorize: onOwnerAuthorize });
    const company = owner({
      schema: z.object({ companyId: z.string() }),
      authorize: onOwnerAuthorize,
    });

    return {
      userAvatar: resource("userAvatar", {
        bucket: ASSET_BUCKET,
        owner: user,
        read: read({ expose: onAvatarRead }),
        upload: user.upload({
          metadata: z.object({
            tag: z.number().optional(),
            tags: z.array(z.string()).optional(),
          }),
          ownedBy: () => OWNER,
        }),
      }),
      companyDocument: resource({
        bucket: ASSET_BUCKET,
        owner: company,
        read: read({
          claim: z.object({ companyId: z.string() }),
          verify: onDocumentVerify,
          expose: onDocumentRead,
        }),
        upload: company.upload({
          metadata: z.object({ folder: z.string() }),
          decorate: onDocumentDecorate,
          ownedBy: () => ({ companyId: "c_1" }),
        }),
      }),
      plainNote: resource({
        bucket: ASSET_BUCKET,
        owner: user,
        read: read({ expose: onAvatarRead }),
      }),
    };
  });

/** A definition with one open kind and one kind whose reads need a verified claim. */
const definition = givenDefinition(bucketConfigs);

/** The same kinds without the bucket the asset rows point at, so signing fails. */
const definitionWithoutAssetBucket = givenDefinition({
  [UPLOAD_BUCKET]: createMemoryBucketConfig(UPLOAD_STORAGE),
});

const execution: InferDefinitionExecutionContext<Definition> = { buckets: bucketConfigs };

/** The claim the companyDocument kind requires. */
const companyClaim = { companyId: "c_1" };

/** A definition whose local map key differs from the stored kind (alias form). */
const aliasedDefinition: Definition = Suitcase.withBuckets<SuitcaseBuckets>(
  bucketConfigs,
).withResources(({ owner, read, resource }) => ({
  avatar: resource("userAvatar", {
    bucket: ASSET_BUCKET,
    owner: owner({ schema: z.object({ userId: z.string() }), authorize: onOwnerAuthorize }),
    read: read({ expose: onAvatarRead }),
  }),
}));

/** A queue that records what it was asked to run, in order, and runs nothing. */
const recordingJobs = () => {
  const enqueued: { name: string; payload: unknown }[] = [];

  const queue: JobQueue<SuitcaseJobs> = {
    ...createNoopJobQueue<SuitcaseJobs>(),
    enqueue: async (name, payload) => void enqueued.push({ name, payload }),
  };

  return { enqueued, queue };
};

/** A resource service on a fresh in-memory backend, plus the rows it writes. */
const givenService = async (
  def: Definition = definition,
  options: Readonly<{ limit?: number; expirationInSeconds?: number }> = {},
) => {
  const { limit, expirationInSeconds } = options;
  const { assets, resources, uploadSessions, transaction } = createMemoryRepositories();
  const repositories = {
    assetRepo: assets,
    resourceRepo: resources,
    uploadSessionRepo: uploadSessions,
  };

  // Both policies stay absent unless a test asks for them, so the service's own defaults
  // are what most of these tests exercise.
  const context = {
    ...repositories,
    definition: def,
    ...(limit !== undefined && { createResolverLimit: () => limit }),
    ...(expirationInSeconds !== undefined && {
      createExpirationInSeconds: () => expirationInSeconds,
    }),
  };

  const jobs = recordingJobs();
  const assetService = new AssetService<AssetServiceContext>(
    { ...context, jobs: jobs.queue, isInTransaction: false, toServiceFailure },
    transaction,
  );
  const service = new ResourceService(
    { ...context, assetService, isInTransaction: false, toServiceFailure },
    transaction,
  );

  return { service, repositories, jobs };
};

/** Inserts a resource, letting the in-memory backend generate its id. */
const givenResource = (
  repositories: Awaited<ReturnType<typeof givenService>>["repositories"],
  overrides: Partial<EntityInsert<Resource>> = {},
) => repositories.resourceRepo.insert({ ...resourceData(), ...overrides });

/** Inserts the asset a resource row points at, so the join can find it. */
const givenAsset = (
  repositories: Awaited<ReturnType<typeof givenService>>["repositories"],
  overrides: Partial<Asset> = {},
) => repositories.assetRepo.insert({ ...ASSET, ...overrides });

beforeEach(() => {
  vi.restoreAllMocks();
  onOwnerAuthorize.mockReset().mockReturnValue(undefined);
  onAvatarRead.mockReset().mockReturnValue(true);
  onDocumentRead.mockReset().mockReturnValue(true);
  onDocumentVerify.mockReset().mockImplementation(({ claim }) => claim);
  onDocumentDecorate.mockClear();
});

describe("ResourceService", () => {
  describe("createOrResource", () => {
    it("creates a resource when none matches", async () => {
      const { service, repositories } = await givenService();

      await expect(service.createOrResource(resourceData()).unwrap()).resolves.toMatchObject({
        created: true,
      });
      await expect(repositories.resourceRepo.findMany({})).resolves.toMatchObject([
        { assetId: ASSET.id, kind: "userAvatar", owner: OWNER, metadata: null, label: null },
      ]);
    });

    it("returns the existing resource for an identical request", async () => {
      const { service, repositories } = await givenService();
      const existing = await givenResource(repositories);

      await expect(service.createOrResource(resourceData()).unwrap()).resolves.toEqual({
        created: false,
        resource: existing,
      });
      await expect(repositories.resourceRepo.findMany({})).resolves.toHaveLength(1);
    });

    it("ignores fields outside the duplicate identity", async () => {
      const { service, repositories } = await givenService();
      const existing = await givenResource(repositories);

      await expect(
        service
          .createOrResource(resourceData({ label: "renamed", fileName: "dog.png", updatedAt: NOW }))
          .unwrap(),
      ).resolves.toEqual({ created: false, resource: existing });
    });

    it("creates a resource for another kind", async () => {
      const { service, repositories } = await givenService();
      await expect(service.createOrResource(resourceData()).unwrap()).resolves.toMatchObject({
        created: true,
      });

      await expect(
        service
          .createOrResource(resourceData({ kind: "companyDocument", owner: { companyId: "c_1" } }))
          .unwrap(),
      ).resolves.toMatchObject({ created: true });
      await expect(repositories.resourceRepo.findMany({})).resolves.toHaveLength(2);
    });

    it("creates a resource for another owner", async () => {
      const { service, repositories } = await givenService();
      await expect(service.createOrResource(resourceData()).unwrap()).resolves.toMatchObject({
        created: true,
      });

      await expect(
        service.createOrResource(resourceData({ owner: { userId: "u_2" } })).unwrap(),
      ).resolves.toMatchObject({ created: true });
      await expect(repositories.resourceRepo.findMany({})).resolves.toHaveLength(2);
    });

    it("creates a resource for different metadata", async () => {
      const { service, repositories } = await givenService();
      await expect(
        service.createOrResource(resourceData({ metadata: { tag: 1 } })).unwrap(),
      ).resolves.toMatchObject({ created: true });

      await expect(
        service.createOrResource(resourceData({ metadata: { tag: 2 } })).unwrap(),
      ).resolves.toMatchObject({ created: true });
      await expect(repositories.resourceRepo.findMany({})).resolves.toHaveLength(2);
    });

    it("rejects a kind that is not defined", async () => {
      const { service, repositories } = await givenService();

      await expect(
        service.createOrResource(resourceData({ kind: "unlisted" })).unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.INVALID_INPUT,
        message: "Resource kind not defined. Forgot to define it in Suitcase?",
        details: { kind: "unlisted" },
      });
      await expect(repositories.resourceRepo.findMany({})).resolves.toEqual([]);
    });

    it("rejects an owner that does not match the kind's schema", async () => {
      const { service, repositories } = await givenService();

      await expect(
        service.createOrResource(resourceData({ kind: "companyDocument" })).unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.INVALID_INPUT,
        message: "Resource owner does not match the kind's owner schema",
        details: { kind: "companyDocument" },
      });
      await expect(repositories.resourceRepo.findMany({})).resolves.toEqual([]);
    });
  });

  describe("update", () => {
    it("patches the row and hands the owner both sides of the change", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service, repositories } = await givenService();
      const row = await givenResource(repositories);
      const delta = { id: row.id, label: "renamed" };
      const patched = { ...row, label: "renamed", updatedAt: expect.any(String) };

      await expect(service.update({ execution, delta }).unwrap()).resolves.toEqual(patched);
      expect(onOwnerAuthorize).toHaveBeenCalledWith(
        expect.objectContaining({
          action: ResourceAction.UPDATE,
          resource: row,
          newResource: patched,
          delta: { label: "renamed" },
          execution,
        }),
      );
    });

    it("ignores identity fields a caller smuggles into the delta", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service, repositories } = await givenService();
      const row = await givenResource(repositories);
      const delta = { id: row.id, kind: "companyDocument" } as ResourceUpdate;

      await expect(service.update({ execution, delta }).unwrap()).resolves.toEqual({
        ...row,
        updatedAt: expect.any(String),
      });
      await expect(repositories.resourceRepo.findById(row.id)).resolves.toMatchObject({
        kind: "userAvatar",
      });
    });

    it("validates and stores a metadata patch", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service, repositories } = await givenService();
      const row = await givenResource(repositories);

      await expect(
        service.update({ execution, delta: { id: row.id, metadata: { tags: ["a"] } } }).unwrap(),
      ).resolves.toMatchObject({ metadata: { tags: ["a"] } });
    });

    it("clears metadata when the patch is null", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service, repositories } = await givenService();
      const row = await givenResource(repositories, { metadata: { tags: ["a"] } });

      await expect(
        service.update({ execution, delta: { id: row.id, metadata: null } }).unwrap(),
      ).resolves.toMatchObject({ metadata: null });
    });

    it("rejects a metadata patch the kind's schema rejects", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service, repositories } = await givenService();
      const row = await givenResource(repositories);

      await expect(
        service
          .update({
            execution,
            delta: { id: row.id, metadata: { tags: "not-an-array" } },
          })
          .unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.PRECONDITION_FAILED,
        message: "Invalid resource metadata",
      });
      await expect(repositories.resourceRepo.findById(row.id)).resolves.toEqual(row);
    });

    it("rejects metadata for a kind that declares no schema", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service, repositories } = await givenService();
      const row = await givenResource(repositories, { kind: "plainNote" });

      await expect(
        service.update({ execution, delta: { id: row.id, metadata: { tags: ["a"] } } }).unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.PRECONDITION_FAILED,
        message: "Resource kind does not accept metadata",
      });
    });

    it("decorates a metadata update with the update action", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service, repositories } = await givenService();
      const row = await givenResource(repositories, {
        kind: "companyDocument",
        owner: { companyId: "c_1" },
      });

      await expect(
        service.update({ execution, delta: { id: row.id, metadata: { folder: "x" } } }).unwrap(),
      ).resolves.toMatchObject({ metadata: { folder: "x", locked: true } });

      expect(onDocumentDecorate).toHaveBeenCalledWith(
        expect.objectContaining({
          action: ResourceAction.UPDATE,
          metadata: { folder: "x" },
          owner: { companyId: "c_1" },
          resource: expect.objectContaining({ id: row.id }),
        }),
      );
    });

    it("leaves metadata and the decorator alone when the patch omits metadata", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service, repositories } = await givenService();
      const row = await givenResource(repositories, {
        kind: "companyDocument",
        owner: { companyId: "c_1" },
        metadata: { folder: "x", locked: true },
      });

      await expect(
        service.update({ execution, delta: { id: row.id, label: "Renamed" } }).unwrap(),
      ).resolves.toMatchObject({ label: "Renamed", metadata: { folder: "x", locked: true } });

      expect(onDocumentDecorate).not.toHaveBeenCalled();
    });

    it("reports an unknown id without authorizing", async () => {
      const { service } = await givenService();
      const id = crypto.randomUUID();

      await expect(
        service.update({ execution, delta: { id, label: "x" } }).unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.NOT_FOUND,
        details: { id },
      });
      expect(onOwnerAuthorize).not.toHaveBeenCalled();
    });

    test.for([
      { result: false, message: "Not permitted" },
      { result: "not yours" as const, message: "not yours" },
    ])("rolls the patch back when the owner denies ($result)", async ({ result, message }) => {
      const { service, repositories } = await givenService();
      const row = await givenResource(repositories);
      onOwnerAuthorize.mockReturnValue(result);

      await expect(
        service.update({ execution, delta: { id: row.id, label: "x" } }).unwrap(),
      ).rejects.toMatchObject({ code: ServiceErrorCode.FORBIDDEN, message });
      await expect(repositories.resourceRepo.findById(row.id)).resolves.toEqual(row);
    });
  });

  describe("delete", () => {
    it("removes and returns the row", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service, repositories } = await givenService();
      const row = await givenResource(repositories);

      await expect(service.delete({ execution, resourceId: row.id }).unwrap()).resolves.toEqual(
        row,
      );
      await expect(repositories.resourceRepo.findById(row.id)).resolves.toBeNull();
      expect(onOwnerAuthorize).toHaveBeenCalledWith(
        expect.objectContaining({
          action: ResourceAction.DELETE,
          resource: row,
          execution,
        }),
      );
    });

    it("marks the asset once its last resource is gone", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service, repositories, jobs } = await givenService();
      const asset = await givenAsset(repositories);
      const row = await givenResource(repositories, { assetId: asset.id });

      await service.delete({ execution, resourceId: row.id }).unwrap();

      await expect(repositories.assetRepo.findById(asset.id)).resolves.toMatchObject({
        status: AssetStatus.DELETED,
        deletedAt: expect.any(String),
      });
      expect(jobs.enqueued).toEqual([{ name: "assets.purge", payload: { assetId: asset.id } }]);
    });

    it("keeps the asset while another resource still points at it", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service, repositories, jobs } = await givenService();
      const asset = await givenAsset(repositories);
      const doomed = await givenResource(repositories, { assetId: asset.id });
      await givenResource(repositories, { assetId: asset.id, owner: { userId: "u_2" } });

      await service.delete({ execution, resourceId: doomed.id }).unwrap();

      await expect(repositories.assetRepo.findById(asset.id)).resolves.toMatchObject({
        status: AssetStatus.ACTIVE,
        deletedAt: null,
      });
      expect(jobs.enqueued).toEqual([]);
    });

    it("reports an unknown id without authorizing", async () => {
      const { service } = await givenService();
      const id = crypto.randomUUID();

      await expect(service.delete({ execution, resourceId: id }).unwrap()).rejects.toMatchObject({
        code: ServiceErrorCode.NOT_FOUND,
        details: { id },
      });
      expect(onOwnerAuthorize).not.toHaveBeenCalled();
    });

    it("restores the row when the owner denies", async () => {
      onOwnerAuthorize.mockReturnValue(false);
      const { service, repositories, jobs } = await givenService();
      const row = await givenResource(repositories);

      await expect(
        service.delete({ execution, resourceId: row.id }).unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.FORBIDDEN,
      });
      await expect(repositories.resourceRepo.findById(row.id)).resolves.toEqual(row);
      expect(jobs.enqueued).toEqual([]);
    });
  });

  describe("authorizeMutation", () => {
    const event = (resource: Resource) => ({ action: ResourceAction.DELETE, resource }) as const;

    it("passes when the owner authorizer approves", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service } = await givenService();
      const resource = resourceRow();

      await expect(
        service.authorizeMutation({ execution, event: event(resource) }).unwrap(),
      ).resolves.toBeUndefined();
      expect(onOwnerAuthorize).toHaveBeenCalledWith(
        expect.objectContaining({
          action: ResourceAction.DELETE,
          resource,
          owner: OWNER,
          execution,
          transaction: expect.objectContaining({
            isInTransaction: false,
            resourceService: service,
          }),
        }),
      );
    });

    it("rejects a resource whose owner does not match the kind's schema", async () => {
      const { service } = await givenService();
      const resource = resourceRow({ owner: { companyId: "c_1" } });

      await expect(
        service.authorizeMutation({ execution, event: event(resource) }).unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.FORBIDDEN,
        message: "Resource owner does not match the kind's owner schema",
      });
      expect(onOwnerAuthorize).not.toHaveBeenCalled();
    });

    it("finds a kind whose local map key is an alias", async () => {
      onOwnerAuthorize.mockReturnValue(true);
      const { service } = await givenService(aliasedDefinition);

      await expect(
        service.authorizeMutation({ execution, event: event(resourceRow()) }).unwrap(),
      ).resolves.toBeUndefined();
      expect(onOwnerAuthorize).toHaveBeenCalled();
    });

    it("rejects an unknown kind without authorizing", async () => {
      const { service } = await givenService();
      const resource = resourceRow({ kind: "unknown" });

      await expect(
        service.authorizeMutation({ execution, event: event(resource) }).unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.FORBIDDEN,
        message: "Resource kind has no owner. Forgot to define it in Suitcase?",
        details: { id: resource.id, kind: "unknown" },
      });
      expect(onOwnerAuthorize).not.toHaveBeenCalled();
    });

    test.for([
      { result: false, message: "Not permitted" },
      { result: undefined, message: "Not permitted" },
      { result: "not yours" as const, message: "not yours" },
    ])("rejects when the owner denies ($result)", async ({ result, message }) => {
      onOwnerAuthorize.mockReturnValue(result);
      const { service } = await givenService();

      await expect(
        service.authorizeMutation({ execution, event: event(resourceRow()) }).unwrap(),
      ).rejects.toMatchObject({ code: ServiceErrorCode.FORBIDDEN, message });
    });
  });

  describe("listReadable", () => {
    it("returns the readable resources with their assets attached", async () => {
      const { service, repositories } = await givenService();
      const asset = await givenAsset(repositories);
      const first = await givenResource(repositories);
      const denied = await givenResource(repositories);
      onAvatarRead.mockReturnValue([first.id]);

      await expect(
        service
          .listReadable({ execution, requestedIds: [first.id, denied.id], claims: {} })
          .unwrap(),
      ).resolves.toMatchObject([{ id: first.id, asset: { id: asset.id } }]);
    });

    it("requires the claim a kind declares", async () => {
      const { service, repositories } = await givenService();
      await givenAsset(repositories);
      const document = await givenResource(repositories, { kind: "companyDocument" });

      await expect(
        service.listReadable({ execution, requestedIds: [document.id], claims: {} }).unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.NOT_FOUND,
        message: "Resource kind requires a claim for read authorization",
      });
      expect(onDocumentVerify).not.toHaveBeenCalled();
    });

    it("drops resources whose asset row is gone", async () => {
      const { service, repositories } = await givenService();
      const orphan = await givenResource(repositories);

      await expect(
        service.listReadable({ execution, requestedIds: [orphan.id], claims: {} }).unwrap(),
      ).resolves.toEqual([]);
    });
  });

  describe("resolve", () => {
    it("resolves a readable resource into an entry with its naming and link", async () => {
      const { service, repositories } = await givenService();
      await givenAsset(repositories);
      const resource = await givenResource(repositories);

      const [entry] = await service
        .resolve({ execution, requestedIds: [resource.id], claims: {} })
        .unwrap();

      expect(entry).toMatchObject({
        ok: true,
        id: resource.id,
        label: null,
        fileName: "cat.png",
        url: { type: "signed" },
      });
    });

    it("reports an unknown id as not found", async () => {
      const { service } = await givenService();
      const missing = crypto.randomUUID();

      await expect(
        service.resolve({ execution, requestedIds: [missing], claims: {} }).unwrap(),
      ).resolves.toEqual([{ ok: false, id: missing, code: ServiceErrorCode.NOT_FOUND }]);
    });

    it("reports an unreadable resource exactly like a missing one", async () => {
      const { service, repositories } = await givenService();
      await givenAsset(repositories);
      const resource = await givenResource(repositories);
      onAvatarRead.mockReturnValue(false);

      await expect(
        service.resolve({ execution, requestedIds: [resource.id], claims: {} }).unwrap(),
      ).resolves.toEqual([{ ok: false, id: resource.id, code: ServiceErrorCode.NOT_FOUND }]);
    });

    it("reports a resource whose asset row is gone as not found", async () => {
      const { service, repositories } = await givenService();
      const orphan = await givenResource(repositories);

      await expect(
        service.resolve({ execution, requestedIds: [orphan.id], claims: {} }).unwrap(),
      ).resolves.toEqual([{ ok: false, id: orphan.id, code: ServiceErrorCode.NOT_FOUND }]);
    });

    it("answers with unresolved entries only, instead of failing the call", async () => {
      const { service, repositories } = await givenService();
      await givenAsset(repositories);
      const unreadable = await givenResource(repositories);
      const missing = crypto.randomUUID();
      onAvatarRead.mockReturnValue(false);

      await expect(
        service.resolve({ execution, requestedIds: [unreadable.id, missing], claims: {} }).unwrap(),
      ).resolves.toEqual([
        { ok: false, id: unreadable.id, code: ServiceErrorCode.NOT_FOUND },
        { ok: false, id: missing, code: ServiceErrorCode.NOT_FOUND },
      ]);
    });

    it("keeps the entries in requested order across kinds", async () => {
      const { service, repositories } = await givenService();
      await givenAsset(repositories);
      const document = await givenResource(repositories, { kind: "companyDocument" });
      const avatar = await givenResource(repositories);

      await expect(
        service
          .resolve({
            execution,
            requestedIds: [document.id, avatar.id],
            claims: { companyDocument: companyClaim },
          })
          .unwrap(),
      ).resolves.toMatchObject([
        { ok: true, id: document.id },
        { ok: true, id: avatar.id },
      ]);
    });

    it("collapses a repeated id into a single entry", async () => {
      const { service, repositories } = await givenService();
      await givenAsset(repositories);
      const resource = await givenResource(repositories);

      const entries = await service
        .resolve({ execution, requestedIds: [resource.id, resource.id], claims: {} })
        .unwrap();

      expect(entries).toHaveLength(1);
      expect(entries).toMatchObject([{ ok: true, id: resource.id }]);
    });

    it("rejects a request over the configured limit", async () => {
      const { service, repositories } = await givenService(definition, { limit: 2 });
      await givenAsset(repositories);
      const first = await givenResource(repositories);
      const second = await givenResource(repositories);
      const third = await givenResource(repositories);

      await expect(
        service
          .resolve({ execution, requestedIds: [first.id, second.id, third.id], claims: {} })
          .unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.INVALID_INPUT,
        message: "Cannot resolve more than 2 resources at once.",
        details: { actual: 3, limit: 2 },
      });
    });

    it("falls back to the default limit when the context supplies none", async () => {
      const { service } = await givenService();
      const requestedIds = Array.from({ length: ResourceService.DEFAULT_RESOLVE_LIMIT + 1 }, () =>
        crypto.randomUUID(),
      );

      await expect(
        service.resolve({ execution, requestedIds, claims: {} }).unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.INVALID_INPUT,
        details: { actual: requestedIds.length, limit: ResourceService.DEFAULT_RESOLVE_LIMIT },
      });
    });

    it("signs each link with the expiration the context supplies", async () => {
      const { service, repositories } = await givenService(definition, { expirationInSeconds: 60 });
      await givenAsset(repositories);
      const resource = await givenResource(repositories);
      const signLink = vi.spyOn(bucketConfigs[ASSET_BUCKET].storage, "createDownloadUrl");

      await expect(
        service.resolve({ execution, requestedIds: [resource.id], claims: {} }).unwrap(),
      ).resolves.toMatchObject([{ ok: true, id: resource.id }]);

      expect(signLink).toHaveBeenCalledWith(expect.objectContaining({ expiresInSeconds: 60 }));
    });

    it("reports a link that cannot be signed instead of failing the call", async () => {
      const { service, repositories } = await givenService(definitionWithoutAssetBucket);
      await givenAsset(repositories);
      const resource = await givenResource(repositories);

      await expect(
        service.resolve({ execution, requestedIds: [resource.id], claims: {} }).unwrap(),
      ).resolves.toMatchObject([
        { ok: false, id: resource.id, code: ServiceErrorCode.PRECONDITION_FAILED },
      ]);
    });

    it("keeps the links that do sign when a sibling cannot", async () => {
      const { service, repositories } = await givenService();
      await givenAsset(repositories);
      const brokenAsset = await givenAsset(repositories, {
        id: crypto.randomUUID(),
        bucket: "undeclared",
      });
      const resolvable = await givenResource(repositories);
      const broken = await givenResource(repositories, { assetId: brokenAsset.id });

      await expect(
        service
          .resolve({ execution, requestedIds: [resolvable.id, broken.id], claims: {} })
          .unwrap(),
      ).resolves.toMatchObject([
        { ok: true, id: resolvable.id },
        { ok: false, id: broken.id, code: ServiceErrorCode.PRECONDITION_FAILED },
      ]);
    });
  });

  describe("filterReadable", () => {
    it("allows every requested resource when the kind exposes everything", async () => {
      const { service } = await givenService();
      const requested = [withAsset(resourceRow()), withAsset(resourceRow())];

      await expect(
        service.filterReadable({ execution, requested, claims: {} }).unwrap(),
      ).resolves.toEqual(requested);
    });

    it("batches by kind and verifies each kind's claim once", async () => {
      const { service } = await givenService();
      const avatars = [withAsset(resourceRow()), withAsset(resourceRow())];
      const documents = [withAsset(resourceRow({ kind: "companyDocument" }))];

      await expect(
        service
          .filterReadable({
            execution,
            requested: [...avatars, ...documents],
            claims: { companyDocument: companyClaim },
          })
          .unwrap(),
      ).resolves.toEqual([...avatars, ...documents]);

      expect(onAvatarRead).toHaveBeenCalledTimes(1);
      expect(onAvatarRead).toHaveBeenCalledWith(
        expect.objectContaining({ requested: avatars, execution }),
      );
      expect(onDocumentVerify).toHaveBeenCalledTimes(1);
      expect(onDocumentVerify).toHaveBeenCalledWith(
        expect.objectContaining({ claim: companyClaim, execution }),
      );
      expect(onDocumentRead).toHaveBeenCalledWith(
        expect.objectContaining({ requested: documents, scope: companyClaim }),
      );
    });

    it("hands expose the verified scope, not the claim", async () => {
      const { service } = await givenService();
      const document = withAsset(resourceRow({ kind: "companyDocument" }));
      onDocumentVerify.mockReturnValue({ companyId: "verified" });

      await expect(
        service
          .filterReadable({
            execution,
            requested: [document],
            claims: { companyDocument: companyClaim },
          })
          .unwrap(),
      ).resolves.toEqual([document]);

      expect(onDocumentRead).toHaveBeenCalledWith(
        expect.objectContaining({ scope: { companyId: "verified" } }),
      );
    });

    it("exposes nothing when the claim cannot be verified", async () => {
      const { service } = await givenService();
      const document = withAsset(resourceRow({ kind: "companyDocument" }));
      onDocumentVerify.mockImplementation(() => {
        throw new ServiceError(ServiceErrorCode.FORBIDDEN, "Not a member of that company");
      });

      await expect(
        service
          .filterReadable({
            execution,
            requested: [document],
            claims: { companyDocument: companyClaim },
          })
          .unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.FORBIDDEN,
        message: "Not a member of that company",
      });
      expect(onDocumentRead).not.toHaveBeenCalled();
    });

    it("keeps only the resources explicitly allowed by id", async () => {
      const { service } = await givenService();
      const first = withAsset(resourceRow());
      const second = withAsset(resourceRow());
      onAvatarRead.mockReturnValue([first.id]);

      await expect(
        service.filterReadable({ execution, requested: [first, second], claims: {} }).unwrap(),
      ).resolves.toEqual([first]);
    });

    it("keeps resources an authorizer allows by id object", async () => {
      const { service } = await givenService();
      const first = withAsset(resourceRow());
      const second = withAsset(resourceRow());
      onAvatarRead.mockReturnValue([{ id: first.id }]);

      await expect(
        service.filterReadable({ execution, requested: [first, second], claims: {} }).unwrap(),
      ).resolves.toEqual([first]);
    });

    it("preserves the caller's order across kinds", async () => {
      const { service } = await givenService();
      const avatar = withAsset(resourceRow());
      const document = withAsset(resourceRow({ kind: "companyDocument" }));
      const otherAvatar = withAsset(resourceRow());

      await expect(
        service
          .filterReadable({
            execution,
            requested: [avatar, document, otherAvatar],
            claims: { companyDocument: companyClaim },
          })
          .unwrap(),
      ).resolves.toEqual([avatar, document, otherAvatar]);
    });

    it("keeps only the resources explicitly allowed by reference", async () => {
      const { service } = await givenService();
      const first = withAsset(resourceRow());
      const second = withAsset(resourceRow());
      onAvatarRead.mockReturnValue([second]);

      await expect(
        service.filterReadable({ execution, requested: [first, second], claims: {} }).unwrap(),
      ).resolves.toEqual([second]);
    });

    test.for([false, undefined])(
      "returns nothing when a kind exposes nothing (%s)",
      async (denial) => {
        const { service } = await givenService();
        onAvatarRead.mockReturnValue(denial);

        await expect(
          service
            .filterReadable({ execution, requested: [withAsset(resourceRow())], claims: {} })
            .unwrap(),
        ).resolves.toEqual([]);
      },
    );

    it("rejects an undefined kind", async () => {
      const { service } = await givenService();

      await expect(
        service
          .filterReadable({
            execution,
            requested: [withAsset(resourceRow({ kind: "unknown" }))],
            claims: {},
          })
          .unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.NOT_FOUND,
        message: "Resource kind not defined. Forgot to define it in Suitcase?",
        details: { kind: "unknown" },
      });
    });

    it("requires the claim the kind declares", async () => {
      const { service } = await givenService();

      await expect(
        service
          .filterReadable({
            execution,
            requested: [withAsset(resourceRow({ kind: "companyDocument" }))],
            claims: {},
          })
          .unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.NOT_FOUND,
        message: "Resource kind requires a claim for read authorization",
        details: { kind: "companyDocument" },
      });
      expect(onDocumentVerify).not.toHaveBeenCalled();
      expect(onDocumentRead).not.toHaveBeenCalled();
    });

    it("rejects a claim that does not match the kind's schema", async () => {
      const { service } = await givenService();

      await expect(
        service
          .filterReadable({
            execution,
            requested: [withAsset(resourceRow({ kind: "companyDocument" }))],
            claims: { companyDocument: { companyId: 1 } },
          })
          .unwrap(),
      ).rejects.toMatchObject({
        code: ServiceErrorCode.INVALID_INPUT,
        message: "Resource claim does not match the kind's schema",
        details: { kind: "companyDocument" },
      });
      expect(onDocumentVerify).not.toHaveBeenCalled();
      expect(onDocumentRead).not.toHaveBeenCalled();
    });

    it("does not let one kind's expose vouch for another kind's resource", async () => {
      const { service } = await givenService();
      const avatar = withAsset(resourceRow());
      const document = withAsset(resourceRow({ kind: "companyDocument" }));
      onAvatarRead.mockReturnValue([avatar.id, document.id]);
      onDocumentRead.mockReturnValue(false);

      await expect(
        service
          .filterReadable({
            execution,
            requested: [avatar, document],
            claims: { companyDocument: companyClaim },
          })
          .unwrap(),
      ).resolves.toEqual([avatar]);
    });
  });
});
