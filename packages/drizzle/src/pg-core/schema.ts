import {
  type Asset,
  type AssetHashAlgorithm,
  AssetStatus,
  type Resource,
  type ResourceMetadata,
  type ResourceOwner,
  type UploadIntent,
  type UploadMetadata,
  type UploadSession,
  UploadStatus,
} from "@softzweig/suitcase-core";
import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export type AssetRow = typeof assets.$inferSelect;
export type ResourceRow = typeof resources.$inferSelect;
export type UploadSessionRow = typeof uploadSessions.$inferSelect;

/**
 * A UTC instant stored as `timestamptz` and read back as the ISO-8601 string the contracts use.
 *
 * Drizzle's own `mode: "string"` hands back the driver's text form (`2026-11-28 12:34:56.789+00`),
 * which is not an ISO timestamp, and `Date` mode would change every row type and with it the
 * identity mappers in `PostgresRepository`. Normalizing in the column keeps row and DTO the same
 * shape while the database compares instants, so ordering never depends on the string form or on
 * the database collation. Millisecond precision matches what the ISO strings can carry, so a
 * value read, written back and read again is unchanged.
 */
const isoTimestamp = customType<{ data: string; driverData: string }>({
  dataType: () => "timestamp (3) with time zone",
  // Canonical on both sides: UTC with milliseconds. A client value carrying an offset or no
  // fractional part cannot make two representations of one instant compare as different rows.
  fromDriver: (value) => new Date(value).toISOString(),
  toDriver: (value) => new Date(value).toISOString(),
});

/** The instant a timestamp default writes, in the canonical ISO form the contracts use. */
const now = () => new Date().toISOString();

/**
 * The insert default of a nullable timestamp: a new row has not been updated yet. Without it
 * drizzle falls back to the column's update function on insert as well.
 */
const neverUpdated = () => sql`null`;

const assets = pgTable(
  "assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // A delete marks the row instead of removing it, since the bytes may be reused and the purge
    // runs out of band. Reads filter on this column, which is why it is a state and not just a
    // nullable timestamp.
    status: text("status").$type<AssetStatus>().notNull().default(AssetStatus.ACTIVE),
    deletedAt: isoTimestamp("deleted_at"),
    hashHex: text("hash_hex").notNull(),
    hashAlgorithm: text("hash_algorithm").$type<AssetHashAlgorithm>().notNull(),
    size: integer("size").notNull(),
    mimeType: text("mime_type").notNull(),
    bucket: text("bucket").notNull(),
    key: text("key").notNull(),
    createdAt: isoTimestamp("created_at").notNull().$defaultFn(now),
    updatedAt: isoTimestamp("updated_at").$defaultFn(neverUpdated).$onUpdateFn(now),
  } satisfies Record<keyof Asset, unknown>,
  (table) => [
    // Content addressing makes the digest the natural key, scoped to the bucket
    // that stores the object: this is both the "do we already have these bytes?"
    // lookup and the guarantee that a bucket holds one row per content.
    uniqueIndex().on(table.bucket, table.hashHex, table.hashAlgorithm),
    // A physical object backs one asset only, so (bucket, key) is unique too —
    // and the index serves the point read taken when an object is fetched by
    // its location rather than through an asset row.
    uniqueIndex().on(table.bucket, table.key),
  ],
);

const resources = pgTable(
  "resources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assetId: uuid("asset_id")
      .notNull()
      // RESTRICT, not CASCADE: the domain deletes dependents explicitly, so the
      // database only has to refuse a delete that forgot them.
      .references(() => assets.id, { onDelete: "restrict", onUpdate: "cascade" }),
    kind: text("kind").notNull(),
    owner: jsonb("owner").$type<ResourceOwner>().notNull(),
    label: text("label"),
    fileName: text("file_name").notNull(),
    metadata: jsonb("metadata").$type<ResourceMetadata>(),
    createdAt: isoTimestamp("created_at").notNull().$defaultFn(now),
    updatedAt: isoTimestamp("updated_at").$defaultFn(neverUpdated).$onUpdateFn(now),
  } satisfies Record<keyof Resource, unknown>,
  (table) => [
    // Reference counting and garbage collection walk from an asset to its
    // resources; without this every asset deletion scans the table.
    index().on(table.assetId),
    // `owner` is an open record, so "list what this principal owns" is asked as
    // containment (`owner @> '{"userId": …}'`). `jsonb_path_ops` indexes exactly
    // that operator, in less space and with fewer false positives than the
    // default op class. Expression indexes need an explicit name.
    index("resources_owner_gin").using("gin", sql`${table.owner} jsonb_path_ops`),
    // Listings are newest first; a descending index turns that into an index
    // scan instead of a sort over every matching row.
    index().on(table.createdAt.desc()),
    // Identity is `(assetId, kind, owner, metadata)` compared with absolute
    // equality, and only the first two are typed columns a btree can hold: `owner`
    // and `metadata` are `jsonb`, which has no btree (or hash) operator class at
    // all. They make a selective prefix anyway, one asset and kind share a
    // handful of rows, so the jsonb comparisons run over what this index leaves,
    // not over the table. The kind prefix also serves reads that only know a kind.
    index().on(table.kind, table.assetId),
  ],
);

const uploadSessions = pgTable(
  "upload_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    status: text("status").$type<UploadStatus>().notNull(),
    // Nullable: the session outlives the resource it produced, losing only the link.
    resourceId: uuid("resource_id").references(() => resources.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Set when initialize skipped the transfer for a reuse candidate. Finalize re-resolves a
    // candidate, and uses this to fail retryably if none is left instead of promoting no bytes.
    deduplicated: boolean("deduplicated").notNull().default(false),
    kind: text("kind").notNull(),
    // Resolved and validated at init, then copied onto the resource at
    // finalize: the decision the session was authorized under, not a re-guess.
    owner: jsonb("owner").$type<ResourceOwner>().notNull(),
    // What the client stated about the upload, validated at init against the kind's
    // intent schema. Kept for the same reason as `owner`: finalize runs later and
    // must not depend on the client having sent the same thing twice.
    intent: jsonb("intent").$type<UploadIntent>(),
    metadata: jsonb("metadata").$type<UploadMetadata>(),
    hashHex: text("hash_hex").notNull(),
    hashAlgorithm: text("hash_algorithm").$type<AssetHashAlgorithm>().notNull(),
    size: integer("size").notNull(),
    mimeType: text("mime_type").notNull(),
    fileName: text("file_name").notNull(),
    expiresAt: isoTimestamp("expires_at").notNull(),
    createdAt: isoTimestamp("created_at").notNull().$defaultFn(now),
    updatedAt: isoTimestamp("updated_at").$defaultFn(neverUpdated).$onUpdateFn(now),
  } satisfies Record<keyof UploadSession, unknown>,
  (table) => [
    // Expiry only ever sweeps sessions that can still expire, so a partial index
    // stays proportional to in-flight uploads instead of growing with completed
    // history, and the sweep touches this index alone.
    index()
      .on(table.expiresAt)
      .where(sql`${table.status} <> ${sql.raw(`'${UploadStatus.COMPLETED}'`)}`),
    // A resource is created by one session, but any later session that finds the same bytes
    // resolves onto it too, so the link is looked up, not enforced. The index serves both the
    // reverse lookup and the "what did this session resolve to" read.
    index().on(table.resourceId),
    // Sessions are resumed and reported on per kind, and the flow of one kind is
    // the natural scope for both, so the column is worth seeking on directly.
    index().on(table.kind),
  ],
);

export const tables = Object.freeze({ assets, resources, uploadSessions });
