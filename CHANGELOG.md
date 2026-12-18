# @bedrock-core/bds-runner

## 1.0.1

### Patch Changes

- [`f384b6c`](https://github.com/bedrock-core/bds-runner/commit/f384b6c6ef9532aafc63fbff063a2945f72bcf00) Thanks [@drav0011](https://github.com/drav0011)! - Attribute nested subpack archives to their parent pack during optimization so conversion validates only top-level packs.

## 1.0.0

### Major Changes

- [`37946b5`](https://github.com/bedrock-core/bds-runner/commit/37946b5f2c7af09aa1617d0e4db70c4e89096b2b) Thanks [@drav0011](https://github.com/drav0011)! - Require Node.js 26.15.1 or newer. Run the TypeScript source directly in a checkout and ship native ES modules with TypeScript declarations. The CLI rejects unknown options, missing values and duplicate single-value options. Test summaries expose pass, fail and absent outcomes. Use the result callback or IDE events to observe completion. Pack conversion validates all outputs before replacing existing packs. The public API includes `resetWorldChunks` and `writeWorldPackReferences` for custom test hosts.

### Patch Changes

- [`4bad471`](https://github.com/bedrock-core/bds-runner/commit/4bad471a24a997fdaf9516116a1e9fe8e49b15ff) Thanks [@drav0011](https://github.com/drav0011)! - Give each selected GameTest its own idle window within the shared deadline. A late pass cannot change a timed-out result. Retain profiler output and report capture failures, preserve cancellation during debugger attachment and release the server on interrupted runs.

## 0.3.1

### Patch Changes

- [`b6243c5`](https://github.com/bedrock-core/bds-runner/commit/b6243c50f3067e424e0d1e6f97f01e16ffc39bfd) Thanks [@drav0011](https://github.com/drav0011)! - Enable authenticated player connections for keep-alive inspection and allow online-mode configuration in server properties.

- [`b6243c5`](https://github.com/bedrock-core/bds-runner/commit/b6243c50f3067e424e0d1e6f97f01e16ffc39bfd) Thanks [@drav0011](https://github.com/drav0011)! - Capture native CPU profiles and diagnostics during GameTests, support Minecraft debugger attachment before tests, and expose per-run server properties and instrumentation hooks.
  
  Await asynchronous result handlers while the server remains alive so debugger captures can finish before teardown.

## 0.3.0

### Minor Changes

- [`62915b2`](https://github.com/bedrock-core/bds-runner/commit/62915b22b16bc977ad5ed583f023bae7533dbda9) Thanks [@drav0011](https://github.com/drav0011)! - Support named server instances with fixed UDP port pairs. Refresh named instances when the selected build changes while retaining their executable path.

- [`dcbbab4`](https://github.com/bedrock-core/bds-runner/commit/dcbbab416afce516616adafa1777b93c98875ade) Thanks [@drav0011](https://github.com/drav0011)! - Support BRPAK, BRARCHIVE and unpacked PackOptimizer output, detect written pack formats and measure every output pack independently of converter logs. Preserve legacy unpacking on older BDS builds.

### Patch Changes

- [`09e48aa`](https://github.com/bedrock-core/bds-runner/commit/09e48aa171244bea7cfb181375a6558bb9fab7ef) Thanks [@drav0011](https://github.com/drav0011)! - Export a standalone editor schema for runner options alongside the server-specific generated schema.

## 0.2.1

### Patch Changes

- cec3bde: Retain the census and verdicts from every sequential GameTest batch within a run.

## 0.2.0

### Minor Changes

- [`260ed4f`](https://github.com/bedrock-core/bds-runner/commit/260ed4f2e403ab9d340ea84d1549e31b040f2b09) Thanks [@drav0011](https://github.com/drav0011)! - Support optional experiment NBT keys in `bds-runner.json` and enable them when preparing new or existing runner worlds. Configuration validation and its generated schema reject malformed, duplicate, and reserved metadata keys.

### Patch Changes

- [`b257d1b`](https://github.com/bedrock-core/bds-runner/commit/b257d1bd18fdd8871d3290cc82ef4efef180264d) Thanks [@drav0011](https://github.com/drav0011)! - Discover test packs by their manifests in single-pack inputs and build directories with arbitrary pack folder names. Support several behavior and resource packs in the same build directory.

## 0.1.0

### Minor Changes

- [`b93b2de`](https://github.com/bedrock-core/bds-runner/commit/b93b2dee974272adadf79094ead5447663a00144) Thanks [@drav0011](https://github.com/drav0011)! - GameTests run headlessly on a real Bedrock Dedicated Server, and CI gets an exit code.
  
  A GameTest is only meaningful on the engine that will run it, and the only engine there is runs as
  a server. `bc-bds run` fetches the pinned build, lays the project's packs into a world, enables the
  beta APIs the suites need, starts the server, runs a tagged set, reads the verdicts back off the
  console and exits with a code CI can branch on.
  
  ```sh
  bc-bds fetch
  bc-bds run --packs build/main --packs build/peer --tag core --expect-registered 18
  ```
  
  `--expect-registered` is the guard that makes a green run mean something: a suite that never
  registered cannot fail, so the run is only a pass when the count the project expects actually
  registered. Failure kinds are distinguished on the way out — a failing test, a suite that never
  appeared, and the server never coming up are different exit codes, because only one of them is the
  code's fault.
  
  The server is managed rather than scripted at: `BdsServer` owns the process and its console,
  `discoverPacks` reads what a build produced, `renderServerProperties` writes the properties the run
  needs while leaving the rest alone, and `parseReport` / `summarise` / `formatSummary` turn console
  lines into a verdict per test. Each is exported, so a project that wants a different harness can
  build one from the same parts.
  
  `bc-bds fetch` and `bc-bds where` are the cache: a build is downloaded once per version, keyed by
  platform, and reused by every later run.

- [`b93b2de`](https://github.com/bedrock-core/bds-runner/commit/b93b2dee974272adadf79094ead5447663a00144) Thanks [@drav0011](https://github.com/drav0011)! - Packs are optimized by the server's own converter, on the build the packs ask for.
  
  `bc-bds optimize` drives `bedrock_server PackOptimizerConfigPath=<config>`, which reads a directory
  whose subdirectories are each one pack — Regolith's `build/` is already that shape — minifies their
  JSON, packs each folder into a `.brarchive` under `__brarchive/`, and stamps
  `pack_optimization_version` into the manifest. `--unpack` runs it backwards, expanding the archives
  into loose files again. `optimizePacks` is the same thing as a function, returning what each pack
  weighed before and after.
  
  A `.brarchive` is a load-time format, not a compression one: it is an uncompressed per-directory
  container costing about 256 bytes an entry, and what it buys is the client opening one file instead
  of thousands.
  
  A converted pack needs a 1.26.40 or newer client, and the converter does not raise
  `min_engine_version` to say so — which is why the build is chosen from the packs rather than from a
  default. With no `bds-runner.json`, `detectPin` walks the project's manifests, takes the highest
  `min_engine_version` they agree on, and picks the newest build published in that line: `1.26.40`
  resolves to the newest `1.26.40.x`. Running the tests on exactly that build tests the promise the
  packs make to players, and converting on it cannot emit an archive format the promise does not
  allow.
  
  The choice is written out as `bds-runner.json` the moment it is made, so it stops being implicit
  and every later run is reproducible. A project that already has the config file is never detected
  for.

- [`51acb30`](https://github.com/bedrock-core/bds-runner/commit/51acb303a534bbf7e2ef7f6eb92ef3f1ee62ffab) Thanks [@drav0011](https://github.com/drav0011)! - First public release of the BDS GameTest runner. It downloads and provisions BDS, optimizes packs, runs tagged GameTests, and reports CI-ready results. It also rejects optimizer output paths that overlap source packs and cleans up only an incomplete generated world after a failed first boot.
