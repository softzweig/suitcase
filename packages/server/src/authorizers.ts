import type { AuthorizationVerdict } from "@softzweig/spindle-core/service";
import type { Resource, ResourceWithAsset, UploadSession } from "@softzweig/suitcase-core";
import type { SuitcaseServiceContext } from "./services/service.js";

type OrAsPromise<T> = T | Promise<T>;

/**
 * Represents the result of a resource read operation, which can be an array of resource IDs
 * or resource objects, or null, undefined, or a boolean indicating the read status.
 */
export type ResourceReadAuthorization = OrAsPromise<
  (string | Pick<Resource, "id">)[] | null | undefined | boolean
>;

/**
 * The action-specific part of an owner authorization: a mutation may only
 * inspect what it acts on. Uploads see the resource about to be created,
 * updates see both sides of the patch, deletes see the row that goes away.
 *
 * Usage acts on the owner alone, so it carries nothing and the owner is the
 * whole subject.
 */
export type ResourceOwnerAuthorizationPayload =
  | {
      readonly action: typeof ResourceAction.DELETE;
      readonly resource: Resource;
    }
  | {
      readonly action: typeof ResourceAction.UPLOAD;
      readonly upload: UploadSession;
      /** If provided, this is the resource that is going to be reused */
      readonly candidate: Resource | null;
    }
  | {
      readonly action: typeof ResourceAction.UPDATE;
      readonly resource: Resource;
      readonly newResource: Resource;
      readonly delta?: Partial<Resource>;
    }
  | { readonly action: typeof ResourceAction.USAGE };

/** The payloads that act on an existing resource, so the owner can be read off it. */
export type ResourceMutationPayload = Exclude<
  ResourceOwnerAuthorizationPayload,
  { action: typeof ResourceAction.UPLOAD } | { action: typeof ResourceAction.USAGE }
>;

/**
 * Turns the caller's claim into the scope the read may work from.
 *
 * Whatever this returns is what `expose` receives, so a read cannot accidentally work from the
 * unverified claim. Refuse a claim the caller may not make by throwing; the read then fails
 * instead of exposing anything.
 *
 * @human
 */
export type ResourceVerifyClaim<
  TClaim,
  TScope,
  TServerContext,
  TAppContext extends SuitcaseServiceContext,
> = (args: {
  readonly claim: TClaim;
  readonly execution: Readonly<TServerContext>;
  readonly transaction: Readonly<TAppContext>;
}) => OrAsPromise<TScope>;

/**
 * Decides what a read may hand out: everything requested, a subset of it, or nothing.
 *
 * @see {@link ResourceReadAuthorization}
 * @human
 */
export type ResourceExpose<
  TScope,
  TServerContext,
  TAppContext extends SuitcaseServiceContext,
> = (args: {
  /** What {@link ResourceVerifyClaim} produced; `undefined` for a read without a claim. */
  readonly scope: TScope;
  readonly execution: Readonly<TServerContext>;
  readonly transaction: Readonly<TAppContext>;
  readonly requested: readonly Readonly<ResourceWithAsset>[];
}) => ResourceReadAuthorization;

/**
 * The `authorize` function that determines whether an owner is allowed to perform a given action
 * on a resource. Returns an {@link AuthorizationVerdict} indicating whether the action is permitted.
 *
 * @human
 */
export type ResourceOwnerAuthorizer<
  TOwner,
  TServerContext,
  TAppContext extends SuitcaseServiceContext,
> = (
  args: ResourceOwnerAuthorizationPayload & {
    readonly owner: TOwner;
    readonly execution: Readonly<TServerContext>;
    readonly transaction: Readonly<TAppContext>;
  },
) => OrAsPromise<AuthorizationVerdict>;

export type ResourceAction = (typeof ResourceAction)[keyof typeof ResourceAction];

/**
 * What an owner authorizer is asked about: a mutation judging the row it acts on, or `usage`, a
 * read of what the owner holds. Only `true` permits either.
 *
 * @human
 */
export const ResourceAction = Object.freeze({
  UPLOAD: "upload",
  UPDATE: "update",
  DELETE: "delete",
  USAGE: "usage",
});
