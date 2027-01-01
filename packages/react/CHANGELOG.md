# @softzweig/suitcase-react

## 1.1.0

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
  - @softzweig/suitcase-client@1.2.0
  - @softzweig/suitcase-core@1.3.0

## 1.0.3

### Patch Changes

- [`a418007`](https://github.com/softzweig/suitcase/commit/a418007bcde56912c2cc5e474e439ecc6bc31e63) Thanks [@vinznt](https://github.com/vinznt)! - Move the Spindle peers onto the 0.6 family: `@softzweig/spindle-core` is `^0.3.0`,
  `@softzweig/spindle-drizzle` `^0.6.0` and `@softzweig/spindle-memory` `^0.3.0`.
  
  Repositories now page with `paginate({ where, orderBy, cursor, limit })`: Spindle replaced `list`
  and renamed the page request's `filter` to `where`, so `SuitcaseRepository` and the Drizzle
  repositories expose `paginate` instead of `list`. `@softzweig/suitcase-drizzle`'s
  `AbstractDrizzleRepository` no longer carries a paging spec; it takes an optional `{ orderBy }`
  default order instead. The in-memory repositories keep paging by `id` ascending.
- Updated dependencies [[`a418007`](https://github.com/softzweig/suitcase/commit/a418007bcde56912c2cc5e474e439ecc6bc31e63)]:
  - @softzweig/suitcase-client@1.1.3
  - @softzweig/suitcase-core@1.2.1

## 1.0.2

### Patch Changes

- [#73](https://github.com/softzweig/suitcase/pull/73) [`797d0a2`](https://github.com/softzweig/suitcase/commit/797d0a2f808257051d327cd4331efbf42422edff) Thanks [@vinznt](https://github.com/vinznt)! - Fix `useUploadResource().upload()` asking every kind for an intent. The input type is now a union
  over the definition's kinds, so a kind that declares no intent needs none, while a kind that
  declares one still requires exactly that one:
  
  ```ts
  upload({ file, kind: "userAvatar" }); // no intent declared, none sent
  upload({ file, intent: { folderId }, kind: "document" }); // the kind's own intent
  ```

## 1.0.1

### Patch Changes

- [`5cbc9a2`](https://github.com/softzweig/suitcase/commit/5cbc9a2c825e57a542d789147004c3f42e734990) Thanks [@vinznt](https://github.com/vinznt)! - Move the Spindle peers onto the 0.3 family: `@softzweig/spindle-core` is `^0.2.0`,
  `@softzweig/spindle-drizzle` `^0.3.0` and `@softzweig/spindle-memory` `^0.2.2`.
  
  The drizzle bindings now type filters as `DrizzleEntityFilter`, Spindle's `EntityFilter` extended
  with `DrizzleFilterValue`, so operator conditions (`ilike`, ranges and comparisons) work in every
  filter a repository takes. The HTTP transport maps the new `limited` code to 429.
- Updated dependencies [[`5cbc9a2`](https://github.com/softzweig/suitcase/commit/5cbc9a2c825e57a542d789147004c3f42e734990)]:
  - @softzweig/suitcase-client@1.1.1
  - @softzweig/suitcase-core@1.1.2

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
  - @softzweig/suitcase-client@1.0.0
  - @softzweig/suitcase-core@1.0.0
  - @softzweig/suitcase-upload-queue@0.2.0

## 0.1.2

### Patch Changes

- [`2d43e83`](https://github.com/softzweig/suitcase/commit/2d43e83ed5d295c19c8fab0f5d0c19e45d29182b) Thanks [@bonrow](https://github.com/bonrow)! - Republish the packages with the MIT license and public GitHub Packages metadata.
- Updated dependencies [[`2d43e83`](https://github.com/softzweig/suitcase/commit/2d43e83ed5d295c19c8fab0f5d0c19e45d29182b)]:
  - @softzweig/suitcase-client@0.2.1
  - @softzweig/suitcase-core@0.2.1
  - @softzweig/suitcase-upload-queue@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [[`90b96a5`](https://github.com/softzweig/suitcase/commit/90b96a52ca73e5c05eb2e9537a7d3e1486d00f57)]:
  - @softzweig/suitcase-core@0.2.0
  - @softzweig/suitcase-client@0.2.0
  - @softzweig/suitcase-upload-queue@0.1.1

## 0.1.0

### Minor Changes

- [`f07135b`](https://github.com/softzweig/suitcase/commit/f07135be2cbea30851a829611755acf4248a4027) Thanks [@bonrow](https://github.com/bonrow)! - Initial v0.1 release of the Suitcase packages.
  
  Suitcase provides a database- and storage-agnostic definition, upload flow, and authorization model for user-generated content. This release includes the core contracts, server services, HTTP transport, client and React bindings, Drizzle persistence, S3 storage, upload and job queues, and client-side image processing.

### Patch Changes

- Updated dependencies [[`f07135b`](https://github.com/softzweig/suitcase/commit/f07135be2cbea30851a829611755acf4248a4027)]:
  - @softzweig/suitcase-client@0.1.0
  - @softzweig/suitcase-core@0.1.0
  - @softzweig/suitcase-upload-queue@0.1.0
