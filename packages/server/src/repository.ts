import type {
  Entity,
  EntityFilter,
  Repository,
  RepositoryContext,
} from "@softzweig/spindle-core/repository";
import type { Asset, Resource, UploadSession } from "@softzweig/suitcase-core";
import type {
  SuitcaseResourceUsage,
  SuitcaseUploadUsage,
} from "@softzweig/suitcase-core/contracts";

/**
 * A row as an insert accepts it: the fields the backend fills itself, the id and the timestamps,
 * are optional, so a caller only states what it decides.
 *
 * `createdAt` defaults to the insert instant and `updatedAt` to null; the latter is only stamped
 * once the row is patched.
 */
export type SuitcaseInsert<TEntity extends SuitcaseDto> = Omit<
  TEntity,
  "id" | "createdAt" | "updatedAt"
> & {
  id?: string;
  createdAt?: string;
  updatedAt?: string | null;
};

/**
 * A repository whose inserts let the backend fill the id and the timestamps.
 *
 * Everything else is Spindle's repository; only the insert signature is widened, so a plain
 * {@link Repository} still satisfies it.
 */
export interface SuitcaseRepository<
  TEntity extends SuitcaseDto,
  TContext extends RepositoryContext = RepositoryContext,
> extends Omit<Repository<TEntity, TContext>, "insert"> {
  insert(dto: Readonly<SuitcaseInsert<TEntity>>): Promise<TEntity>;
}

/**
 * The repositories a Suitcase server needs, bound to the same context.
 *
 * @human
 */
export interface SuitcaseRepositories<TContext extends RepositoryContext = RepositoryContext> {
  readonly assets: AssetRepository<TContext>;
  readonly resources: ResourceRepository<TContext>;
  readonly uploadSessions: UploadSessionRepository<TContext>;
}

/** The asset storage of a backend. @see {@link Asset} */
export type AssetRepository<TContext extends RepositoryContext = RepositoryContext> =
  SuitcaseRepository<Asset, TContext>;

/** A resource repository also answers how much storage an owner holds. */
export type ResourceRepository<TContext extends RepositoryContext = RepositoryContext> =
  SuitcaseRepository<Resource, TContext> & {
    aggregateUsage(filter: EntityFilter<Resource>): Promise<SuitcaseResourceUsage>;
  };

/** An upload session repository also answers how many bytes are reserved for an owner. */
export type UploadSessionRepository<TContext extends RepositoryContext = RepositoryContext> =
  SuitcaseRepository<UploadSession, TContext> & {
    aggregateUsage(filter: EntityFilter<UploadSession>): Promise<SuitcaseUploadUsage>;
  };

/** Every entity a Suitcase backend stores is identified by a string. */
export type SuitcaseDto = Entity & { id: string };
