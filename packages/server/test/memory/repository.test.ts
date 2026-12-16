import { MemoryStore } from "@softzweig/spindle-memory";
import {
  type Asset,
  AssetStatus,
  type Resource,
  type UploadSession,
} from "@softzweig/suitcase-core";
import { describe, expect, it } from "vitest";

import {
  createMemoryRepositories,
  MemoryRepository,
  MemoryResourceRepository,
  MemoryUploadSessionRepository,
} from "../../src/memory/index.js";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A minimal entity, to exercise the generic repository on its own terms. */
type Note = { readonly id: string; readonly title: string; readonly pinned: boolean };

const createNotes = (createId?: () => string) => {
  const store = new MemoryStore<Note>();

  return { store, notes: new MemoryRepository<Note>(store, createId) };
};

const givenNotes = async () => {
  const { notes } = createNotes();

  await notes.insert({ id: "n_1", title: "first", pinned: true });
  await notes.insert({ id: "n_2", title: "second", pinned: false });

  return notes;
};

describe("MemoryRepository", () => {
  describe("insert", () => {
    it("stores the row it returns", async () => {
      const { notes } = createNotes();
      const row: Note = { id: "n_1", title: "first", pinned: false };

      await expect(notes.insert(row)).resolves.toEqual(row);
      await expect(notes.findById("n_1")).resolves.toEqual(row);
    });

    it("generates a uuid when the insert omits one", async () => {
      const { notes } = createNotes();

      const row = await notes.insert({ title: "first", pinned: false });

      expect(row.id).toMatch(UUID_V4);
      await expect(notes.findById(row.id)).resolves.toEqual(row);
    });

    it("generates ids with the injected generator", async () => {
      const { notes } = createNotes(() => "n_fixed");

      await expect(notes.insert({ title: "first", pinned: false })).resolves.toMatchObject({
        id: "n_fixed",
      });
    });

    it("appends to the rows already stored", async () => {
      const notes = await givenNotes();

      await expect(notes.findMany({})).resolves.toHaveLength(2);
    });

    it("refuses a duplicate id", async () => {
      const notes = await givenNotes();

      await expect(
        notes.insert({ id: "n_1", title: "again", pinned: false }),
      ).rejects.toMatchObject({ code: "conflict" });
    });
  });

  describe("reads", () => {
    it("matches every field of the filter", async () => {
      const notes = await givenNotes();

      await expect(notes.findMany({ pinned: true, title: "first" })).resolves.toEqual([
        { id: "n_1", title: "first", pinned: true },
      ]);
      await expect(notes.findMany({ pinned: true, title: "second" })).resolves.toEqual([]);
    });

    it("treats an array as any-of", async () => {
      const notes = await givenNotes();

      await expect(notes.findMany({ id: ["n_1", "missing"] })).resolves.toEqual([
        { id: "n_1", title: "first", pinned: true },
      ]);
    });

    it("returns null when nothing matches", async () => {
      const notes = await givenNotes();

      await expect(notes.findOne({ title: "missing" })).resolves.toBeNull();
    });
  });

  describe("object filters", () => {
    /** An entity with object-valued fields, the way resources hold `owner` and `metadata`. */
    type Owned = {
      readonly id: string;
      readonly owner: Record<string, unknown>;
      readonly metadata: Record<string, unknown> | null;
    };

    const givenOwned = async () => {
      const store = new MemoryStore<Owned>();
      const owned = new MemoryRepository<Owned>(store);

      await owned.insert({
        id: "o_1",
        owner: { userId: "u_1", system: true },
        metadata: { tags: ["a"], folder: { id: "f" } },
      });
      await owned.insert({ id: "o_2", owner: { userId: "u_2" }, metadata: null });

      return owned;
    };

    it("matches an object field by value, not by instance", async () => {
      const owned = await givenOwned();

      await expect(
        owned.findOne({ owner: { userId: "u_1", system: true } }),
      ).resolves.toMatchObject({ id: "o_1" });
    });

    it("matches regardless of key order", async () => {
      const owned = await givenOwned();

      await expect(
        owned.findOne({ owner: { system: true, userId: "u_1" } }),
      ).resolves.toMatchObject({ id: "o_1" });
    });

    it("matches nested objects and arrays", async () => {
      const owned = await givenOwned();

      await expect(
        owned.findMany({ metadata: { folder: { id: "f" }, tags: ["a"] } }),
      ).resolves.toHaveLength(1);
      await expect(
        owned.findMany({ metadata: { folder: { id: "f" }, tags: ["b"] } }),
      ).resolves.toHaveLength(0);
    });

    it("treats an array of objects as any-of", async () => {
      const owned = await givenOwned();

      await expect(
        owned.findMany({ owner: [{ userId: "u_1", system: true }, { userId: "u_2" }] }),
      ).resolves.toHaveLength(2);
    });

    it("keeps null distinct from a missing field", async () => {
      const owned = await givenOwned();

      await expect(owned.findMany({ metadata: null })).resolves.toEqual([
        expect.objectContaining({ id: "o_2" }),
      ]);
    });
  });

  describe("writes", () => {
    it("patches one row and leaves the others alone", async () => {
      const notes = await givenNotes();

      await expect(notes.patch("n_1", { title: "renamed" })).resolves.toMatchObject({
        id: "n_1",
        title: "renamed",
      });
      await expect(notes.findById("n_2")).resolves.toEqual({
        id: "n_2",
        title: "second",
        pinned: false,
      });
    });

    it("patches every matching row", async () => {
      const notes = await givenNotes();

      await expect(notes.patchWhere({ pinned: true }, { pinned: false })).resolves.toHaveLength(1);
      await expect(notes.findMany({ pinned: true })).resolves.toEqual([]);
    });

    it("returns the rows it deletes and keeps the rest", async () => {
      const notes = await givenNotes();

      await expect(notes.delete(["n_1"])).resolves.toEqual([
        { id: "n_1", title: "first", pinned: true },
      ]);
      await expect(notes.findById("n_1")).resolves.toBeNull();
      await expect(notes.findMany({})).resolves.toHaveLength(1);
    });

    it("deletes every row matching a filter", async () => {
      const notes = await givenNotes();

      await expect(notes.deleteWhere({ pinned: false })).resolves.toEqual([
        { id: "n_2", title: "second", pinned: false },
      ]);
      await expect(notes.findMany({})).resolves.toHaveLength(1);
    });
  });

  describe("transactions", () => {
    it("commits the rows written inside", async () => {
      const { notes } = createNotes();

      await notes.transaction(async (context) => {
        await notes.withContext(context).insert({ id: "n_1", title: "first", pinned: false });
      });

      expect(notes.getContext().isInTransaction).toBe(false);
      await expect(notes.findMany({})).resolves.toHaveLength(1);
    });

    it("rolls the rows back when the callback throws", async () => {
      const { notes } = createNotes();

      const run = notes.transaction(async (context) => {
        await notes.withContext(context).insert({ id: "n_1", title: "first", pinned: false });
        throw new Error("boom");
      });

      await expect(run).rejects.toThrow("boom");
      await expect(notes.findMany({})).resolves.toEqual([]);
    });

    it("rolls back only the nested scope that failed", async () => {
      const { notes } = createNotes();
      const outer = { id: "n_1", title: "first", pinned: false } as const;

      await notes.transaction(async (context) => {
        await notes.withContext(context).insert(outer);

        await expect(
          notes.withContext(context).transaction(async (nested) => {
            await notes.withContext(nested).insert({ id: "n_2", title: "inner", pinned: false });
            throw new Error("boom");
          }),
        ).rejects.toThrow("boom");
      });

      await expect(notes.findMany({})).resolves.toEqual([outer]);
    });

    it("discards the inner commits when the outer scope fails", async () => {
      const { notes } = createNotes();

      await expect(
        notes.transaction(async (context) => {
          await notes.withContext(context).transaction(async (nested) => {
            await notes.withContext(nested).insert({ id: "n_1", title: "inner", pinned: false });
          });
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");

      await expect(notes.findMany({})).resolves.toEqual([]);
    });
  });
});

describe("memory usage", () => {
  const stores = () => ({
    assets: new MemoryStore<Asset>(),
    resources: new MemoryStore<Resource>(),
    uploadSessions: new MemoryStore<UploadSession>(),
  });

  /** An asset row with a size, and a resource pointing at it. */
  const givenResource = async (
    memory: ReturnType<typeof stores>,
    size: number,
    owner: { userId: string } = { userId: "u_1" },
  ) => {
    const assets = new MemoryRepository<Asset>(memory.assets);
    const resources = new MemoryResourceRepository(memory.resources, memory.assets);
    const asset = await assets.insert({
      bucket: "assets",
      createdAt: "2026-01-01T00:00:00.000Z",
      deletedAt: null,
      hashAlgorithm: "sha256",
      hashHex: crypto.randomUUID().replaceAll("-", "") + "a".repeat(32),
      key: `assets/${crypto.randomUUID()}`,
      mimeType: "image/png",
      size,
      status: AssetStatus.ACTIVE,
      updatedAt: null,
    });

    return resources.insert({
      assetId: asset.id,
      createdAt: "2026-01-01T00:00:00.000Z",
      fileName: "cat.png",
      kind: "userAvatar",
      label: null,
      metadata: null,
      owner,
      updatedAt: null,
    });
  };

  it("counts the resources and adds up the assets behind them", async () => {
    const memory = stores();
    const resources = new MemoryResourceRepository(memory.resources, memory.assets);
    await givenResource(memory, 100);
    await givenResource(memory, 250);
    await givenResource(memory, 4000, { userId: "u_2" });

    const usage = await resources.aggregateUsage({ owner: { userId: "u_1" } });

    expect(usage.scope).toBe("resource");
    expect(usage.resourceCount).toBe(2);
    expect(usage.size).toBe(350);
  });

  it("answers zero for a filter that matches nothing", async () => {
    const memory = stores();
    const resources = new MemoryResourceRepository(memory.resources, memory.assets);
    await givenResource(memory, 100);

    const usage = await resources.aggregateUsage({ owner: { userId: "nobody" } });

    expect(usage.resourceCount).toBe(0);
    expect(usage.size).toBe(0);
  });

  it("counts a resource whose asset row is gone as zero bytes", async () => {
    const memory = stores();
    const resources = new MemoryResourceRepository(memory.resources, memory.assets);
    await resources.insert({
      assetId: crypto.randomUUID(),
      createdAt: "2026-01-01T00:00:00.000Z",
      fileName: "cat.png",
      kind: "userAvatar",
      label: null,
      metadata: null,
      owner: { userId: "u_1" },
      updatedAt: null,
    });

    const usage = await resources.aggregateUsage({ owner: { userId: "u_1" } });

    expect(usage.resourceCount).toBe(1);
    expect(usage.size).toBe(0);
  });

  it("counts the upload sessions and their reserved bytes", async () => {
    const memory = stores();
    const uploadSessions = new MemoryUploadSessionRepository(memory.uploadSessions);

    for (const [size, userId] of [
      [64, "u_1"],
      [128, "u_1"],
      [512, "u_2"],
    ] as const) {
      await uploadSessions.insert({
        createdAt: "2026-01-01T00:00:00.000Z",
        expiresAt: "2026-01-01T01:00:00.000Z",
        fileName: "cat.png",
        hashAlgorithm: "sha256",
        hashHex: "a".repeat(64),
        intent: null,
        kind: "avatar",
        metadata: null,
        mimeType: "image/png",
        owner: { userId },
        resourceId: null,
        deduplicated: false,
        size,
        status: "pending",
        updatedAt: null,
      });
    }

    const usage = await uploadSessions.aggregateUsage({ owner: { userId: "u_1" } });

    expect(usage.scope).toBe("upload");
    expect(usage.uploadCount).toBe(2);
    expect(usage.size).toBe(192);
  });
});

describe("createMemoryRepositories", () => {
  it("shares one store between the repositories", async () => {
    const { assets, resources, reset } = createMemoryRepositories();

    const asset = await assets.insert({
      status: AssetStatus.ACTIVE,
      deletedAt: null,
      bucket: "assets",
      key: "assets/cat.png",
      hashAlgorithm: "sha256",
      hashHex: "a".repeat(64),
      size: 3,
      mimeType: "image/png",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: null,
    });
    await resources.insert({
      assetId: asset.id,
      owner: { userId: "u_1" },
      kind: "userAvatar",
      label: null,
      fileName: "cat.png",
      metadata: null,
      createdAt: new Date().toISOString(),
      updatedAt: null,
    });

    await expect(assets.findMany({})).resolves.toHaveLength(1);
    await expect(resources.findMany({ assetId: asset.id })).resolves.toHaveLength(1);

    reset();

    await expect(assets.findMany({})).resolves.toEqual([]);
    await expect(resources.findMany({})).resolves.toEqual([]);
  });

  it("rolls every repository back to the start of the transaction", async () => {
    const { assets, resources, transaction } = createMemoryRepositories();

    const run = transaction({ isInTransaction: false }, async () => {
      const asset = await assets.insert({
        status: AssetStatus.ACTIVE,
        deletedAt: null,
        bucket: "assets",
        key: "assets/cat.png",
        hashAlgorithm: "sha256",
        hashHex: "a".repeat(64),
        size: 3,
        mimeType: "image/png",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: null,
      });
      await resources.insert({
        assetId: asset.id,
        owner: { userId: "u_1" },
        kind: "userAvatar",
        label: null,
        fileName: "cat.png",
        metadata: null,
        createdAt: new Date().toISOString(),
        updatedAt: null,
      });

      throw new Error("boom");
    });

    await expect(run).rejects.toThrow("boom");
    await expect(assets.findMany({})).resolves.toEqual([]);
    await expect(resources.findMany({})).resolves.toEqual([]);
  });

  it("hands the transaction callback a transactional context", async () => {
    const { assets, resources, uploadSessions, transaction } = createMemoryRepositories();

    const context = await transaction(
      {
        isInTransaction: false,
        assetRepo: assets,
        resourceRepo: resources,
        uploadSessionRepo: uploadSessions,
      },
      (context) => Promise.resolve(context),
    );

    // Everything the callback reaches through its context is bound to the
    // transaction, without the caller rebinding anything.
    expect(context.isInTransaction).toBe(true);
    expect(context.assetRepo).not.toBe(assets);
    expect(context.assetRepo.getContext().isInTransaction).toBe(true);
    expect(context.resourceRepo.getContext().isInTransaction).toBe(true);
    expect(context.uploadSessionRepo.getContext().isInTransaction).toBe(true);
  });
});
