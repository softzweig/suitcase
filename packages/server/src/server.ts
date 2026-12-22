import { ServiceError } from "@softzweig/spindle-core/service";
import {
  BaseTransactional,
  FOLLOWS_CONTEXT,
  TRANSACTION_EXECUTOR,
  type Transactional,
  type TransactionalContext,
} from "@softzweig/spindle-core/transactional";
import type { JobHandlers, JobQueue } from "@softzweig/suitcase-job-queue";
import { createNoopJobQueue } from "@softzweig/suitcase-job-queue";
import { createSuitcaseServerApi, type SuitcaseServerApi } from "./api/server-api.js";
import { createJobHandlers, type SuitcaseJobs } from "./jobs.js";
import type { SuitcaseRepositories } from "./repository.js";
import { AssetService, type AssetServiceContext } from "./services/asset.service.js";
import { ResourceService, type ResourceServiceContext } from "./services/resource.service.js";
import { toServiceFailure } from "./services/service.result.js";
import { UploadService, type UploadServiceContext } from "./services/upload.service.js";
import { UsageService } from "./services/usage.service.js";
import { UPLOAD_BUCKET_KEY } from "./storage/storage.buckets.js";
import type { AnyDefinition, InferDefinitionSuppliedContext } from "./suitcase.js";

/**
 * A transaction scope as the services consume it: the runner opens one, hands the services a
 * context bound to it, and commits, rolls back or releases a savepoint around the callback.
 */
export type SuitcaseTransactionRunner = <TContext extends TransactionalContext, TResult>(
  context: TContext,
  work: (context: TContext) => Promise<TResult>,
) => Promise<TResult>;

/** The services one server scope owns, all built with the same transaction runner. */
export interface SuitcaseServices<TDefinition extends AnyDefinition> {
  readonly assets: AssetService<AssetServiceContext<TDefinition>>;
  readonly resources: ResourceService<TDefinition, ResourceServiceContext<TDefinition>>;
  readonly uploads: UploadService<TDefinition, UploadServiceContext<TDefinition>>;
  readonly usage: UsageService<TDefinition>;
}

/** What the server needs to build its services for whichever transaction it is bound to. */
type SuitcaseServerRuntime<TDefinition extends AnyDefinition> = Readonly<{
  definition: TDefinition;
  jobs: JobQueue<SuitcaseJobs>;
  transaction: SuitcaseTransactionRunner;
  createServices: (runner: SuitcaseTransactionRunner) => SuitcaseServices<TDefinition>;
}>;

/**
 * What a server needs from its backend. Everything a definition deliberately cannot carry, so a
 * definition stays data and a deployment can swap any of it.
 */
export interface ServerAdapters {
  readonly repositories: SuitcaseRepositories;
  readonly transaction: SuitcaseTransactionRunner;
  /**
   * The key an upload is stored under in the upload bucket. Defaults to `uploads/<id>`.
   *
   * Must be deterministic: finalize calls it again when it queues the upload bucket cleanup.
   */
  readonly createUploadKey?: (uploadId: string) => string | Promise<string>;
  readonly createJobQueue?: (handlers: JobHandlers<SuitcaseJobs>) => JobQueue<SuitcaseJobs>;
}

const defaultUploadKey = (uploadId: string) => `uploads/${uploadId}`;

/**
 * Replaces the transaction slots of a service context with the caller's state, without copying
 * the caller's own members: a service keeps its repositories, definition and failure converter.
 */
function scopedContext<TContext extends TransactionalContext>(
  context: TContext,
  scope: Readonly<TransactionalContext>,
): TContext {
  return {
    ...context,
    isInTransaction: scope.isInTransaction,
    [TRANSACTION_EXECUTOR]: scope[TRANSACTION_EXECUTOR],
  };
}

/**
 * Binds a transaction runner to the caller's transaction. A context already bound to one is left
 * alone, so a nested scope stays a savepoint on its parent instead of jumping to the outer
 * transaction.
 */
function scopeTransaction(
  transaction: SuitcaseTransactionRunner,
  scope: Readonly<TransactionalContext>,
): SuitcaseTransactionRunner {
  return <TContext extends TransactionalContext, TResult>(
    context: TContext,
    work: (context: TContext) => Promise<TResult>,
  ) => transaction(context.isInTransaction ? context : scopedContext(context, scope), work);
}

/**
 * What `createSuitcaseServer` hands back: the services the server owns, and the api an execution
 * binds. Declared here so consumers can name it instead of inferring the service instances.
 *
 * The server implements {@link Transactional}, and its runtime class is marked `FOLLOWS_CONTEXT`
 * so Spindle rebinds it with a service context: a Spindle service that holds it gets a
 * transaction-bound copy automatically, so operations run from that copy join the ambient
 * transaction even without an explicit {@link withTransaction}.
 */
export interface SuitcaseServer<TDefinition extends AnyDefinition>
  extends Transactional<TransactionalContext>,
    SuitcaseServices<TDefinition> {
  readonly definition: TDefinition;
  readonly jobs: JobQueue<SuitcaseJobs>;
  /**
   * Returns a view of this server whose transactions join the given transaction instead of
   * opening a top-level one. Each scope the services open nests on it as a savepoint, so the work
   * they perform inside a transaction commits or rolls back with the caller's transaction.
   *
   * The argument is the transaction-bound context a Spindle transaction callback receives. Bind
   * the execution afterwards with {@link forExecution}.
   */
  withTransaction(transaction: Readonly<TransactionalContext>): SuitcaseServer<TDefinition>;
  forExecution(
    context: InferDefinitionSuppliedContext<TDefinition>,
  ): SuitcaseServerApi<TDefinition>;
}

/** A server view carrying whichever transaction context it was bound to. */
class TransactionalSuitcaseServer<TDefinition extends AnyDefinition>
  extends BaseTransactional<TransactionalContext>
  implements SuitcaseServer<TDefinition>
{
  /**
   * The marker Spindle's context binding checks, which is what hands a transaction-bound copy to
   * a service context. Kept off the public interface on purpose: ServiceContext only admits
   * marked types that are services.
   */
  readonly [FOLLOWS_CONTEXT] = true;

  private readonly servicesByContext = new WeakMap<
    Readonly<TransactionalContext>,
    SuitcaseServices<TDefinition>
  >();

  constructor(private readonly runtime: SuitcaseServerRuntime<TDefinition>) {
    super({ isInTransaction: false }, runtime.transaction);
  }

  get definition(): TDefinition {
    return this.runtime.definition;
  }

  get jobs(): JobQueue<SuitcaseJobs> {
    return this.runtime.jobs;
  }

  get assets(): AssetService<AssetServiceContext<TDefinition>> {
    return this.services().assets;
  }

  get resources(): ResourceService<TDefinition, ResourceServiceContext<TDefinition>> {
    return this.services().resources;
  }

  get uploads(): UploadService<TDefinition, UploadServiceContext<TDefinition>> {
    return this.services().uploads;
  }

  get usage(): UsageService<TDefinition> {
    return this.services().usage;
  }

  forExecution(
    context: InferDefinitionSuppliedContext<TDefinition>,
  ): SuitcaseServerApi<TDefinition> {
    return createSuitcaseServerApi(this.definition, context, this.services());
  }

  withTransaction(transaction: Readonly<TransactionalContext>): SuitcaseServer<TDefinition> {
    ServiceError.assertValidInput(
      transaction.isInTransaction,
      "withTransaction requires a context bound to a transaction",
    );

    return this.withContext(transaction);
  }

  /** Builds the services once per bound context, joining its transaction when it has one. */
  private services(): SuitcaseServices<TDefinition> {
    const context = this.context;
    const cached = this.servicesByContext.get(context);
    if (cached) return cached;

    const runner = context.isInTransaction
      ? scopeTransaction(this.runtime.transaction, context)
      : this.runtime.transaction;
    const services = this.runtime.createServices(runner);
    this.servicesByContext.set(context, services);
    return services;
  }
}

/**
 * Wires a definition's services into one cohesive server API.
 *
 * The factory awaits every bucket config before the services exist, so a config that cannot be
 * awaited rejects the returned promise instead of failing later. The services are typed off the
 * definition, so `kind`, owner payloads, intents and read claims stay inferred for whoever calls
 * them; the adapters are consumed here and never leak out.
 *
 * @note
 * Migration note: before 2.x the factory was synchronous. From 2.x it is async because bucket
 * configs may be promises. (https://github.com/softzweig/suitcase/issues/80)
 *
 * @example
 * ```ts
 * const server = await createSuitcaseServer(definition, { repositories, transaction });
 * await server.uploads.initialize({ execution, kind: "userAvatar", claims });
 * ```
 *
 * @human
 */
export async function createSuitcaseServer<TDefinition extends AnyDefinition>(
  definition: TDefinition,
  adapters: ServerAdapters,
): Promise<SuitcaseServer<TDefinition>> {
  const {
    repositories,
    transaction,
    createUploadKey = defaultUploadKey,
    createJobQueue = () => createNoopJobQueue<SuitcaseJobs>(),
  } = adapters;

  // Awaited once here so a config that cannot be awaited rejects the factory promise; the
  // services read the definition's own keyed map and never build a second one.
  await Promise.all(Object.values(definition.buckets));

  // The upload bucket is required by every flow, so refuse a definition without it at runtime
  // instead of failing on the first upload.
  const uploadBucket = await definition.buckets[UPLOAD_BUCKET_KEY];
  ServiceError.assert(uploadBucket, "Bucket not found", { key: UPLOAD_BUCKET_KEY });

  const context = Object.freeze({
    definition,
    assetRepo: repositories.assets,
    resourceRepo: repositories.resources,
    uploadSessionRepo: repositories.uploadSessions,
    isInTransaction: false,
    toServiceFailure,
  });

  let rootAssets: AssetService<AssetServiceContext<TDefinition>> | undefined;

  // Built before the services, which enqueue into it. The handlers resolve the root assets
  // service lazily, because it can only be built once the queue it enqueues into exists, and
  // jobs always run through the root scope rather than through a caller's transaction.
  const jobs = createJobQueue(
    createJobHandlers({
      assets: () => {
        ServiceError.assert(rootAssets, "Suitcase server jobs ran before the server was ready");
        return rootAssets;
      },
    }),
  );

  function createServices(runner: SuitcaseTransactionRunner): SuitcaseServices<TDefinition> {
    const assets = new AssetService<AssetServiceContext<TDefinition>>({ ...context, jobs }, runner);
    const resources = new ResourceService<TDefinition, ResourceServiceContext<TDefinition>>(
      { ...context, assetService: assets },
      runner,
    );
    const uploads = new UploadService<TDefinition, UploadServiceContext<TDefinition>>(
      { ...context, assetService: assets, resourceService: resources, createUploadKey, jobs },
      runner,
    );
    const usage = new UsageService<TDefinition>({ ...context, resourceService: resources }, runner);

    return { assets, resources, uploads, usage };
  }

  const server = new TransactionalSuitcaseServer<TDefinition>({
    definition,
    jobs,
    transaction,
    createServices,
  });
  rootAssets = server.assets;
  return server;
}
