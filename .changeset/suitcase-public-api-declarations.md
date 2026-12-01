---
"@softzweig/suitcase-server": minor
"@softzweig/suitcase-client": minor
"@softzweig/suitcase-http": patch
---

Make the public API declarations nameable. A consumer that re-exports the inferred result of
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
