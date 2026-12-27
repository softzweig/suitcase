# @softzweig/suitcase-drizzle

Drizzle-backed repositories for `@softzweig/suitcase-server`, built on
`@softzweig/spindle-drizzle`.

`@softzweig/spindle-drizzle` owns the abstract repository, cursor paging and the
translation of driver constraint errors. This package adds what only Suitcase
knows: the three entity repositories, the usage aggregates its endpoints need,
and adapters that wire one database into `createSuitcaseServer`.

## Usage

Postgres and SQLite bindings ship today, as `./pg-core` and `./sqlite-core`.
Each wires the three repositories and the transaction runner:

```ts
import { drizzle } from "drizzle-orm/node-postgres";
import { createPostgresServerAdapters } from "@softzweig/suitcase-drizzle/pg-core";
import { createSuitcaseServer } from "@softzweig/suitcase-server";

const server = await createSuitcaseServer(definition, createPostgresServerAdapters(drizzle(pool)));
```

## Custom repositories

Extend `AbstractDrizzleRepository` from this package when a repository needs a
different mapping or a usage aggregate. It is Spindle's repository plus the one
aggregate Suitcase's usage endpoints read, and pages by the row id unless a
default `orderBy` is passed to `super`.

```ts
import type { EntityInsert } from "@softzweig/spindle-core/repository";
import { AbstractDrizzleRepository, type DrizzleEntityFilter } from "@softzweig/suitcase-drizzle";
import type { DrizzleDatabase } from "@softzweig/spindle-drizzle";
import { assets } from "./schema.js";

type AssetFilter = DrizzleEntityFilter<Asset>;

export class AssetRepository extends AbstractDrizzleRepository<typeof assets, Asset, AssetFilter> {
  constructor(db: DrizzleDatabase) {
    super(db, assets);
  }

  protected toDto(row: AssetRow): Asset {
    return { id: row.id, key: row.key, size: row.size };
  }

  protected toRow(dto: Readonly<Partial<EntityInsert<Asset>>>): Partial<AssetRow> {
    return { key: dto.key, size: dto.size };
  }

  idFilter(ids: readonly string[]): AssetFilter {
    return { id: [...ids] };
  }
}
```

The base class implements `findMany`, `insert`, `patchWhere` and `deleteWhere`
once; `findOne`, `findById`, `findByIds`, `patch`, `delete`, `count`, `paginate`
and `transaction` are built on them. `paginate` takes a `where` filter, an
`orderBy`, a `limit` and the opaque `cursor` of the previous page.

## Transactions

`transaction` runs the callback against a copy of the repository bound to the
transaction handle, and hands it a `DrizzleContext` so services can tell whether
they are inside one:

```ts
await assets.transaction(async (context) => {
  await resources.withContext(context).patch(resourceId, { label: "Avatar" });
});
```

`context.isInTransaction` is `true` and `context.db` is the transaction handle.
`withContext` is how a second repository joins the same transaction.

## Filters

Filter keys are entity property names and are resolved through the table's
columns. A scalar becomes `=`, an array becomes `in (...)`, `null` becomes
`is null`, and an unknown property throws a `TypeError` instead of silently
widening the query.

A value may also be an operator condition, which compares the property instead of
matching it. `DrizzleEntityFilter` is the filter type that admits them, the
Drizzle extension of Spindle's `EntityFilter`:

```ts
import { between, ilike, isNotNull } from "@softzweig/spindle-drizzle";

await assets.findMany({
  key: ilike("%.png"),
  size: between(1, 10),
  note: isNotNull(),
});
```

The helpers are Spindle's own (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `between`,
`notBetween`, `like`, `notLike`, `ilike`, `notIlike`, `oneOf`, `noneOf`,
`isNotNull`) and wrap drizzle's operators, so the emitted clause is the driver's.
`ilike` and `notIlike` are Postgres only; SQLite rejects them and its `like` is
already case insensitive for ASCII. Conditions work wherever a filter does,
reads and writes alike.
