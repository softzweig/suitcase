# @softzweig/suitcase-server

## 3.1.0

### Minor Changes

- [`e3d831d`](https://github.com/softzweig/suitcase/commit/e3d831df8b8136b64d3ea0b13c0c261a7837b65b) Thanks [@vinznt](https://github.com/vinznt)! - Move the Spindle peers onto the 0.7 family: `@softzweig/spindle-core` is `^0.4.0`,
  `@softzweig/spindle-drizzle` `^0.7.0` and `@softzweig/spindle-memory` `^0.3.2`.
  
  Spindle 0.7 adds ranked PostgreSQL full-text search pagination: `PostgresRepository.search()` and
  `buildSearchVector()` (exported from `@softzweig/spindle-drizzle/pg-core`), with the abstract
  repository's page orchestration extracted into a protected `paginateRows()` method. The family
  also carries the 0.3.1 patch, `SpindlePaginationError`, a `TypeError` subclass thrown for every
  page request the pagination layer refuses, so a transport can map a bad page request without
  catching every `TypeError`. No existing public API changes.

### Patch Changes

- Updated dependencies [[`e3d831d`](https://github.com/softzweig/suitcase/commit/e3d831df8b8136b64d3ea0b13c0c261a7837b65b)]:
  - @softzweig/suitcase-core@1.3.0

## 3.0.0

### Major Changes

- [`a418007`](https://github.com/softzweig/suitcase/commit/a418007bcde56912c2cc5e474e439ecc6bc31e63) Thanks [@vinznt](https://github.com/vinznt)! - Move the Spindle peers onto the 0.6 family: `@softzweig/spindle-core` is `^0.3.0`,
  `@softzweig/spindle-drizzle` `^0.6.0` and `@softzweig/spindle-memory` `^0.3.0`.
  
  Repositories now page with `paginate({ where, orderBy, cursor, limit })`: Spindle replaced `list`
  and renamed the page request's `filter` to `where`, so `SuitcaseRepository` and the Drizzle
  repositories expose `paginate` instead of `list`. `@softzweig/suitcase-drizzle`'s
  `AbstractDrizzleRepository` no longer carries a paging spec; it takes an optional `{ orderBy }`
  default order instead. The in-memory repositories keep paging by `id` ascending.

### Patch Changes

- Updated dependencies [[`a418007`](https://github.com/softzweig/suitcase/commit/a418007bcde56912c2cc5e474e439ecc6bc31e63)]:
  - @softzweig/suitcase-core@1.2.1

## 2.2.0

### Minor Changes

- [#92](https://github.com/softzweig/suitcase/pull/92) [`9d97871`](https://github.com/softzweig/suitcase/commit/9d97871bca7034206e23d59101e0161deff27a89) Thanks [@vinznt](https://github.com/vinznt)! - Add `withTransaction(tx)` to `SuitcaseServer`, and make the server Spindle `Transactional` with the `FOLLOWS_CONTEXT` context-following marker, so operations join a transaction the caller already opened in their own Spindle execution: explicitly through `withTransaction`, or automatically when a Spindle service context holds the server. Every transaction Suitcase opens nests on the given transaction as a savepoint and commits or rolls back with it. Also export the `SuitcaseServices` type.

## 2.1.0

### Minor Changes

- [#88](https://github.com/softzweig/suitcase/pull/88) [`5c7a394`](https://github.com/softzweig/suitcase/commit/5c7a394578c680455de45d758fed25d9e1469088) Thanks [@vinznt](https://github.com/vinznt)! - Deduplicated uploads now always complete through `uploads.finalize`, so the kind's `finalize` hook and resource attachment run even when no bytes were transferred. ([#86](https://github.com/softzweig/suitcase/issues/86))
  
  - `uploads.initialize` keeps reused sessions pending and returns a reuse `candidate` instead of a finalized `resource` with no upload target.
  - `suitcase-client` skips only the byte transfer for reused uploads and still calls `uploads.finalize`.
  - `UploadService.finalize` re-resolves a reusable candidate and runs the existing reuse branch. A deduplicated session with no candidate left fails retryably instead of promoting bytes that were never uploaded.
  - `UploadSession` gains a required `deduplicated` flag, and the Postgres and SQLite schemas.

### Patch Changes

- Updated dependencies [[`5c7a394`](https://github.com/softzweig/suitcase/commit/5c7a394578c680455de45d758fed25d9e1469088)]:
  - @softzweig/suitcase-core@1.2.0

## 2.0.0

### Major Changes

- [#78](https://github.com/softzweig/suitcase/pull/78) [`8ae7d43`](https://github.com/softzweig/suitcase/commit/8ae7d43c5f3768c7073c29cf3ffa57a4f2fa4b3c) Thanks [@vinznt](https://github.com/vinznt)! - Asset rows now store the definition key, which the active definition maps to the storage adapter. This reverses 1.x, where the row stored the physical storage name. Multiple keys may point at the same physical bucket with their own access policy. `createSuitcaseServer` is now async and awaits every bucket config before returning. Rows written by 1.x must be updated to their keys. ([#80](https://github.com/softzweig/suitcase/issues/80))

## 1.4.2

### Patch Changes

- [#78](https://github.com/softzweig/suitcase/pull/78) [`8ae7d43`](https://github.com/softzweig/suitcase/commit/8ae7d43c5f3768c7073c29cf3ffa57a4f2fa4b3c) Thanks [@vinznt](https://github.com/vinznt)! - Resolve an asset's bucket by the storage name stored on its row, so deployments whose definition keys differ from their storage names can read, revive, delete and purge assets again. ([#77](https://github.com/softzweig/suitcase/issues/77))

## 1.4.1

### Patch Changes

- [`5cbc9a2`](https://github.com/softzweig/suitcase/commit/5cbc9a2c825e57a542d789147004c3f42e734990) Thanks [@vinznt](https://github.com/vinznt)! - Move the Spindle peers onto the 0.3 family: `@softzweig/spindle-core` is `^0.2.0`,
  `@softzweig/spindle-drizzle` `^0.3.0` and `@softzweig/spindle-memory` `^0.2.2`.
  
  The drizzle bindings now type filters as `DrizzleEntityFilter`, Spindle's `EntityFilter` extended
  with `DrizzleFilterValue`, so operator conditions (`ilike`, ranges and comparisons) work in every
  filter a repository takes. The HTTP transport maps the new `limited` code to 429.
- Updated dependencies [[`5cbc9a2`](https://github.com/softzweig/suitcase/commit/5cbc9a2c825e57a542d789147004c3f42e734990)]:
  - @softzweig/suitcase-core@1.1.2

## 1.4.0

### Minor Changes

- [#64](https://github.com/softzweig/suitcase/pull/64) [`1f41192`](https://github.com/softzweig/suitcase/commit/1f411920984e9417c7f294ed34198adef2111a9f) Thanks [@vinznt](https://github.com/vinznt)! - Make the public API declarations nameable. A consumer that re-exports the inferred result of
  `createSuitcaseServer` or a Suitcase definition failed to build with `TS2883` because those types
  lived in modules the package entry did not export.
  
  - `@softzweig/suitcase-server` declares an explicit `SuitcaseServer<TDefinition>` return type for
    `createSuitcaseServer` and moves the `withResources` authorizer types (`ResourceExpose`,
    `ResourceOwnerAuthorizer`, `ResourceAction`, and friends) to the root `authorizers` module. The
    root no longer re-exports service or storage types wholesale, and it no longer exports the API
    class or storage values: those require `.../api` and `.../storage`. This removes root value
    exports that 1.3.0 published, so it is breaking for anyone importing those names from the root;
    it ships as a minor because the packages have no external consumers yet.
  - `@softzweig/suitcase-client` exports the upload workflow module (`UploadFile`, `TransferFile`,
    `DigestFile`, `UploadDependencies`, `UploadStart`, `UploadStartResult` and `startUpload`).
  - `@softzweig/suitcase-http` exports `HttpTransportConfigure` alongside the transport options.
  
  `memory`, `repository`, `services`, `api` and `storage` keep their subpath entries. Import
  implementation values from those subpaths; the root entry is for the definition builder, server,
  jobs and the types declaration emit needs.

## 1.3.0

### Minor Changes

- [#62](https://github.com/softzweig/suitcase/pull/62) [`28f7534`](https://github.com/softzweig/suitcase/commit/28f75344a72ea5e6dd2a9514456e20d7beedea90) Thanks [@vinznt](https://github.com/vinznt)! - Add `createKey` to resource definitions, so a kind can name where a newly created asset is stored instead of falling back to the upload session's key. The generator receives the upload session, the resolved owner, the execution context, and a transaction view. It runs only when an asset is actually created: a deduplicated upload keeps the key the existing asset already stores, and a stored key is never regenerated. Leading slashes are stripped, so a predictable prefix such as `avatars/` can drive cache predicates like `shouldCache`.

## 1.2.0

### Minor Changes

- [`257d274`](https://github.com/softzweig/suitcase/commit/257d27416fc05f7f8f0ee6e223af487db7b0067a) Thanks [@vinznt](https://github.com/vinznt)! - Move the Spindle peers onto one release family. `@softzweig/spindle-core` and
  `@softzweig/spindle-drizzle` are now `^0.1.2` and `^0.1.3`, and the optional
  `@softzweig/spindle-memory` peer of `@softzweig/suitcase-server` is `^0.2.1`: memory 0.1.x expects
  core 0.1.1, which no longer matches.

### Patch Changes

- Updated dependencies [[`257d274`](https://github.com/softzweig/suitcase/commit/257d27416fc05f7f8f0ee6e223af487db7b0067a)]:
  - @softzweig/suitcase-core@1.1.1

## 1.1.0

### Minor Changes

- [#59](https://github.com/softzweig/suitcase/pull/59) [`435a7c3`](https://github.com/softzweig/suitcase/commit/435a7c3f33171b31d1df6dd1af48fcc6dc715a8a) Thanks [@vinznt](https://github.com/vinznt)! - Assets now carry `createdAt` and `updatedAt`, and the storage layer owns both timestamps.
  
  - `AssetSchema` (and the `Asset` type) includes `createdAt` and a nullable `updatedAt`, matching
    resources and upload sessions.
  - The Postgres and SQLite `assets` tables gain `created_at` and `updated_at`, so the shipped
    migration is regenerated. Across all three tables, `created_at` now defaults to the insert
    instant and `updated_at` defaults to null and is stamped on every update. The defaults are
    runtime-only in Drizzle, so they add no migration change of their own.
  - `@softzweig/suitcase-server` exports `SuitcaseInsert` and `SuitcaseRepository`: an insert may
    leave out `id`, `createdAt` and `updatedAt` for the backend to fill. Services stop supplying
    `createdAt`, and the memory repositories apply the same defaults, so an insert never states a
    timestamp unless it is part of the work, such as pinning an upload session's `createdAt` to the
    instant its expiry was derived from.

### Patch Changes

- Updated dependencies [[`435a7c3`](https://github.com/softzweig/suitcase/commit/435a7c3f33171b31d1df6dd1af48fcc6dc715a8a)]:
  - @softzweig/suitcase-core@1.1.0

## 1.0.0

### Major Changes

- [#49](https://github.com/softzweig/suitcase/pull/49) [`c9ece62`](https://github.com/softzweig/suitcase/commit/c9ece62abae9b565bad1ff6c7cb7d0aa535b67c2) Thanks [@vinznt](https://github.com/vinznt)! - Migrate the extracted primitives to `@softzweig/spindle-core` and
  `@softzweig/spindle-drizzle`.
  
  The errors, services, transactions and repositories Suitcase used to own now live
  in Spindle, so this release consumes them instead of duplicating them:
  
  - The result vocabulary is Spindle's: `SpindleResult`, `SpindleFailure`,
    `SpindleErrorCode` and `SpindleFailureSchema`, imported from
    `@softzweig/spindle-core/result`. `@softzweig/suitcase-core` no longer
    re-exports them.
  - Services extend Spindle's `Service` and every public method is checked against
    `ServiceExecutionContract`. A use case returns a `ServiceExecution`: call
    `run()` for a `SpindleResult` or `unwrap()` to throw. The server API returns
    the same executions.
  - `ServiceError` comes from `@softzweig/spindle-core/service`, and the
    storage-aware failure converter must be part of a service context as
    `toServiceFailure`. `createSuitcaseServer` supplies it.
  - Repositories implement Spindle's `Repository` contract, which adds `count` and
    cursor paging through `list`. `AbstractSuitcaseRepository`,
    `SuitcaseRepository`, `SuitcaseDtoFilter` and `SuitcaseInsert` are gone; use
    `AbstractRepository`, `Repository`, `EntityFilter` and `EntityInsert`.
  - `@softzweig/suitcase-drizzle` builds on `@softzweig/spindle-drizzle`. Its
    `AbstractDrizzleRepository` takes `<TTable, TEntity, TFilter>`, a constructor
    of `(db, table)` and pages by the row id.
  - The in-memory backend uses `@softzweig/spindle-memory` stores and exports
    `createMemoryRepositories()`, which wires the three repositories and the
    transaction runner. `@softzweig/suitcase-server/memory` no longer re-exports
    `MemoryStore`.
  - `@softzweig/suitcase-server` no longer exports the transaction primitives;
    import them from `@softzweig/spindle-core/transactional`.

### Minor Changes

- [#51](https://github.com/softzweig/suitcase/pull/51) [`00e0507`](https://github.com/softzweig/suitcase/commit/00e05071d3498d63a0bbc3b5c46bb8035f65e66f) Thanks [@vinznt](https://github.com/vinznt)! - Dependencies that have to be shared with the consumer are now peer dependencies: `zod`, `drizzle-orm`, the `@softzweig/spindle-*` packages, and the `@softzweig/suitcase-*` packages. npm 7 and pnpm 8 install peers on their own, so existing installs keep working; Yarn Berry and `--legacy-peer-deps` users have to install them explicitly. `@softzweig/spindle-memory` is an optional peer, needed only by the `memory` entry point.
  
  Version conflicts that a nested copy used to hide now surface as peer warnings, so align `zod`, `drizzle-orm` and the suitcase packages with the ranges each package declares.

### Patch Changes

- Updated dependencies [[`00e0507`](https://github.com/softzweig/suitcase/commit/00e05071d3498d63a0bbc3b5c46bb8035f65e66f), [`c9ece62`](https://github.com/softzweig/suitcase/commit/c9ece62abae9b565bad1ff6c7cb7d0aa535b67c2)]:
  - @softzweig/suitcase-core@1.0.0

## 0.2.1

### Patch Changes

- [`2d43e83`](https://github.com/softzweig/suitcase/commit/2d43e83ed5d295c19c8fab0f5d0c19e45d29182b) Thanks [@bonrow](https://github.com/bonrow)! - Republish the packages with the MIT license and public GitHub Packages metadata.
- Updated dependencies [[`2d43e83`](https://github.com/softzweig/suitcase/commit/2d43e83ed5d295c19c8fab0f5d0c19e45d29182b)]:
  - @softzweig/suitcase-core@0.2.1
  - @softzweig/suitcase-job-queue@0.1.1

## 0.2.0

### Minor Changes

- [#41](https://github.com/softzweig/suitcase/pull/41) [`90b96a5`](https://github.com/softzweig/suitcase/commit/90b96a52ca73e5c05eb2e9537a7d3e1486d00f57) Thanks [@bonrow](https://github.com/bonrow)! - Add opt-in resource metadata schemas and decorators. A schema types the client claim and is enforced by the server: a kind without one refuses client metadata, and a schema that does not allow `undefined` makes the claim required. Decorators can add server-owned fields, reuse matches on the stored metadata, and updates run through the same decorator with the update action. Upload hooks now see a required intent whenever the kind declares a non-optional intent schema. Also fixes NULL filters in the Drizzle repository.

### Patch Changes

- Updated dependencies [[`90b96a5`](https://github.com/softzweig/suitcase/commit/90b96a52ca73e5c05eb2e9537a7d3e1486d00f57)]:
  - @softzweig/suitcase-core@0.2.0

## 0.1.0

### Minor Changes

- [`f07135b`](https://github.com/softzweig/suitcase/commit/f07135be2cbea30851a829611755acf4248a4027) Thanks [@bonrow](https://github.com/bonrow)! - Initial v0.1 release of the Suitcase packages.
  
  Suitcase provides a database- and storage-agnostic definition, upload flow, and authorization model for user-generated content. This release includes the core contracts, server services, HTTP transport, client and React bindings, Drizzle persistence, S3 storage, upload and job queues, and client-side image processing.

### Patch Changes

- Updated dependencies [[`f07135b`](https://github.com/softzweig/suitcase/commit/f07135be2cbea30851a829611755acf4248a4027)]:
  - @softzweig/suitcase-core@0.1.0
  - @softzweig/suitcase-job-queue@0.1.0
