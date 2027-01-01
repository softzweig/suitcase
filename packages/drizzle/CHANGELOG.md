# @softzweig/suitcase-drizzle

## 2.1.0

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
  - @softzweig/suitcase-server@3.1.0

## 2.0.0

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
  - @softzweig/suitcase-server@3.0.0

## 1.4.0

### Minor Changes

- [#88](https://github.com/softzweig/suitcase/pull/88) [`5c7a394`](https://github.com/softzweig/suitcase/commit/5c7a394578c680455de45d758fed25d9e1469088) Thanks [@vinznt](https://github.com/vinznt)! - Deduplicated uploads now always complete through `uploads.finalize`, so the kind's `finalize` hook and resource attachment run even when no bytes were transferred. ([#86](https://github.com/softzweig/suitcase/issues/86))
  
  - `uploads.initialize` keeps reused sessions pending and returns a reuse `candidate` instead of a finalized `resource` with no upload target.
  - `suitcase-client` skips only the byte transfer for reused uploads and still calls `uploads.finalize`.
  - `UploadService.finalize` re-resolves a reusable candidate and runs the existing reuse branch. A deduplicated session with no candidate left fails retryably instead of promoting bytes that were never uploaded.
  - `UploadSession` gains a required `deduplicated` flag, and the Postgres and SQLite schemas.

### Patch Changes

- Updated dependencies [[`5c7a394`](https://github.com/softzweig/suitcase/commit/5c7a394578c680455de45d758fed25d9e1469088)]:
  - @softzweig/suitcase-core@1.2.0
  - @softzweig/suitcase-server@2.1.0

## 1.3.1

### Patch Changes

- Updated dependencies [[`8ae7d43`](https://github.com/softzweig/suitcase/commit/8ae7d43c5f3768c7073c29cf3ffa57a4f2fa4b3c)]:
  - @softzweig/suitcase-server@2.0.0

## 1.3.0

### Minor Changes

- [`5cbc9a2`](https://github.com/softzweig/suitcase/commit/5cbc9a2c825e57a542d789147004c3f42e734990) Thanks [@vinznt](https://github.com/vinznt)! - Move the Spindle peers onto the 0.3 family: `@softzweig/spindle-core` is `^0.2.0`,
  `@softzweig/spindle-drizzle` `^0.3.0` and `@softzweig/spindle-memory` `^0.2.2`.
  
  The drizzle bindings now type filters as `DrizzleEntityFilter`, Spindle's `EntityFilter` extended
  with `DrizzleFilterValue`, so operator conditions (`ilike`, ranges and comparisons) work in every
  filter a repository takes. The HTTP transport maps the new `limited` code to 429.

### Patch Changes

- Updated dependencies [[`5cbc9a2`](https://github.com/softzweig/suitcase/commit/5cbc9a2c825e57a542d789147004c3f42e734990)]:
  - @softzweig/suitcase-core@1.1.2
  - @softzweig/suitcase-server@1.4.1

## 1.2.1

### Patch Changes

- [`257d274`](https://github.com/softzweig/suitcase/commit/257d27416fc05f7f8f0ee6e223af487db7b0067a) Thanks [@vinznt](https://github.com/vinznt)! - Move the Spindle peers onto one release family. `@softzweig/spindle-core` and
  `@softzweig/spindle-drizzle` are now `^0.1.2` and `^0.1.3`, and the optional
  `@softzweig/spindle-memory` peer of `@softzweig/suitcase-server` is `^0.2.1`: memory 0.1.x expects
  core 0.1.1, which no longer matches.
- Updated dependencies [[`257d274`](https://github.com/softzweig/suitcase/commit/257d27416fc05f7f8f0ee6e223af487db7b0067a)]:
  - @softzweig/suitcase-core@1.1.1
  - @softzweig/suitcase-server@1.2.0

## 1.2.0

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
  - @softzweig/suitcase-server@1.1.0

## 1.1.0

### Minor Changes

- [#54](https://github.com/softzweig/suitcase/pull/54) [`c773bdf`](https://github.com/softzweig/suitcase/commit/c773bdfc409eb3851230011e84c5e95fc4871d91) Thanks [@vinznt](https://github.com/vinznt)! - Store instants as `timestamptz (3)` in the Postgres schema instead of `text`.
  
  Comparisons and ordering are now the database's, not the string's: equality no longer
  depends on how an ISO value is spelled, ordering no longer depends on the database
  collation, and range filters, `now()` and date functions become usable. Rows still carry
  the same ISO-8601 strings, so no DTO, contract, row type or mapper changed.
  
  SQLite keeps `text`, which is its only option and correct there for canonical values.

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
  - @softzweig/suitcase-server@1.0.0

## 0.1.2

### Patch Changes

- [`2d43e83`](https://github.com/softzweig/suitcase/commit/2d43e83ed5d295c19c8fab0f5d0c19e45d29182b) Thanks [@bonrow](https://github.com/bonrow)! - Republish the packages with the MIT license and public GitHub Packages metadata.
- Updated dependencies [[`2d43e83`](https://github.com/softzweig/suitcase/commit/2d43e83ed5d295c19c8fab0f5d0c19e45d29182b)]:
  - @softzweig/suitcase-core@0.2.1
  - @softzweig/suitcase-server@0.2.1

## 0.1.1

### Patch Changes

- [#41](https://github.com/softzweig/suitcase/pull/41) [`90b96a5`](https://github.com/softzweig/suitcase/commit/90b96a52ca73e5c05eb2e9537a7d3e1486d00f57) Thanks [@bonrow](https://github.com/bonrow)! - Add opt-in resource metadata schemas and decorators. A schema types the client claim and is enforced by the server: a kind without one refuses client metadata, and a schema that does not allow `undefined` makes the claim required. Decorators can add server-owned fields, reuse matches on the stored metadata, and updates run through the same decorator with the update action. Upload hooks now see a required intent whenever the kind declares a non-optional intent schema. Also fixes NULL filters in the Drizzle repository.
- Updated dependencies [[`90b96a5`](https://github.com/softzweig/suitcase/commit/90b96a52ca73e5c05eb2e9537a7d3e1486d00f57)]:
  - @softzweig/suitcase-core@0.2.0
  - @softzweig/suitcase-server@0.2.0

## 0.1.0

### Minor Changes

- [`f07135b`](https://github.com/softzweig/suitcase/commit/f07135be2cbea30851a829611755acf4248a4027) Thanks [@bonrow](https://github.com/bonrow)! - Initial v0.1 release of the Suitcase packages.
  
  Suitcase provides a database- and storage-agnostic definition, upload flow, and authorization model for user-generated content. This release includes the core contracts, server services, HTTP transport, client and React bindings, Drizzle persistence, S3 storage, upload and job queues, and client-side image processing.

### Patch Changes

- Updated dependencies [[`f07135b`](https://github.com/softzweig/suitcase/commit/f07135be2cbea30851a829611755acf4248a4027)]:
  - @softzweig/suitcase-core@0.1.0
  - @softzweig/suitcase-server@0.1.0
