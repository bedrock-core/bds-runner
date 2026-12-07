import fs from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import {
  cacheDir,
  CONFIG_FILE,
  findConfig,
  loadConfig,
  pinnedVersion,
  platformKey,
  projectRoot,
  resolveInstance,
  schemaFile,
  serverDir,
  serverExecutable,
  type VersionOverride,
} from './bds/paths.ts';
import { detectPin } from './bds/detect.ts';
import { type OptimizeMode, optimizePacks } from './bds/optimize.ts';
import { channelOf, fetchIndex, LATEST } from './bds/versions.ts';
import { resolveBds } from './bds/resolve.ts';
import { formatSummary } from './report/summary.ts';
import { runGameTests } from './run.ts';
import { writeConfigSchema } from './server/schema.ts';
import { testEvents } from './report/events.ts';

/**
 *   0  every test passed, or only known failures did
 *   1  tests failed
 *   2  the run could not be trusted: no server, no boot, nothing announced, a bad tag
 *
 * 1 and 2 are distinct so a broken harness cannot look like broken code.
 */
const EXIT = { ok: 0, testsFailed: 1, infrastructure: 2 };

const USAGE = `
bc-bds — run Minecraft GameTests on a Bedrock Dedicated Server

  bc-bds run --packs <dir> (--tag <tag> | --test <class:name> | --tests-file <path> | --all) [options]
  bc-bds capabilities          print supported IDE protocol features
  bc-bds optimize --packs <dir> --out <dir> [--mode <format> | --unpack]
  bc-bds fetch                 download and cache the server
  bc-bds where                 print the resolved server directory and version

Build selection for run, optimize, fetch and where:
  --bds-version <v>            an exact build, or "latest"
  --bds-channel <c>            stable | preview
  --config <path>              a bds-runner.json to read instead of searching
  --instance <name>            executable instance for run or where (default: selected build version)

Options for \`run\`:
  --packs <dir>                single pack or a folder of built packs; repeatable, so
                               several addons share one world            (required)
  --tag <tag>                  gametest tag to run
  --test <class:name>          run one registered GameTest
  --tests-file <path>          JSON array of selected test identifiers
  --all                        run the default native test set
  --events                     stream versioned JSON events for IDE integrations
  --expect-registered <n>      fail unless the engine announces n tests
  --known-failure <id>         a test expected to fail; repeatable
  --allow-script-errors        report uncaught script errors without failing
  --origin "<x> <y> <z>"       where to place the test plots     (default "8 -60 8")
  --idle <seconds>             quiet time that ends a run                (default 45)
  --timeout <seconds>          time limit for GameTest execution       (default 900)
  --port <n>                   server port                            (default 19140)
  --fresh                      recreate the server tree and world from scratch
  --keep-alive                 after the results, keep the server up so you can
                               join and look at the plots; \`stop\` or Ctrl+C ends it
  --offline                    never download; fail if the cache is cold
  --profile                    capture native CPU profiles and diagnostics during tests
  --profile-dir <dir>          directory for captures (implies --profile)
  --debug                      wait for the Minecraft debugger before running tests
  --debug-port <n>             VS Code listener TCP port (default 19144; implies --debug)
  --debug-timeout <seconds>    time allowed for debugger attachment (default 120)
  --quiet                      do not echo server output
  --json <path>                also write the result as JSON

Options for \`optimize\` — convert built packs using the selected BDS build:
  --packs <dir>                directory holding one subfolder per pack;
                               build/ is already this shape                (required)
  --out <dir>                  where the converted packs are written; has to sit
                               outside --packs                             (required)
  --mode <format>              brpak | brarchive | unpacked; defaults to the server's
                               default format. BRPAK requires a compatible client
  --unpack                     alias for --mode unpacked, including older BDS builds
  --verbose                    echo the converter's own per-file lines
  --offline                    never download; fail if the cache is cold
`.trimStart();

interface Args {
  command: string;
  values: Map<string, string[]>;
  flags: Set<string>;
}

const buildOptions = ['bds-version', 'bds-channel', 'config'];
const optionsByCommand: Record<string, { values: string[]; flags: string[] }> = {
  run: {
    values: [...buildOptions, 'packs', 'tag', 'test', 'tests-file', 'expect-registered', 'known-failure', 'origin',
      'idle', 'timeout', 'port', 'instance', 'debug-port', 'debug-timeout', 'profile-dir', 'json'],
    flags: ['all', 'events', 'allow-script-errors', 'fresh', 'keep-alive', 'offline', 'profile', 'debug', 'quiet'],
  },
  optimize: { values: [...buildOptions, 'packs', 'out', 'mode'], flags: ['unpack', 'verbose', 'offline'] },
  fetch: { values: buildOptions, flags: [] },
  where: { values: [...buildOptions, 'port', 'instance'], flags: [] },
  capabilities: { values: [], flags: [] },
  help: { values: [], flags: [] },
};

function parseArgs(argv: string[]): Args {
  const [command = 'help', ...options] = argv;
  const values = new Map<string, string[]>();
  const flags = new Set<string>();
  const spec = Object.hasOwn(optionsByCommand, command) ? optionsByCommand[command] : undefined;

  if (!spec) { throw new Error(`Unknown command "${command}". Run bc-bds help for usage.`); }

  for (let i = 0; i < options.length; i++) {
    const option = options[i];
    const key = option.slice(2);

    if (!option.startsWith('--') || (!spec.flags.includes(key) && !spec.values.includes(key))) {
      throw new Error(`Unknown option for ${command}: ${option}`);
    }

    if (spec.flags.includes(key)) { flags.add(key); continue; }

    const value = options[++i];

    if (!value || value.startsWith('--')) { throw new Error(`${option} requires a value`); }

    if (values.has(key) && !(command === 'run' && ['packs', 'known-failure'].includes(key))) {
      throw new Error(`${option} may only be specified once`);
    }

    values.set(key, [...values.get(key) ?? [], value]);
  }

  return { command, values, flags };
}

const first = (args: Args, key: string): string | undefined => args.values.get(key)?.[0];

const number = (args: Args, key: string): number | undefined => {
  const raw = first(args, key);

  if (raw === undefined) { return undefined; }

  const value = Number(raw);

  if (!Number.isFinite(value)) { throw new Error(`--${key} must be a number, got "${raw}"`); }

  return value;
};

/** `--bds-version` / `--bds-channel` / `--config`, accepted by every command. */
function versionOverride(args: Args): VersionOverride {
  const channel = first(args, 'bds-channel');

  if (channel !== undefined && channel !== 'stable' && channel !== 'preview') {
    throw new Error(`--bds-channel must be "stable" or "preview", got "${channel}"`);
  }

  return {
    version: first(args, 'bds-version'),
    channel,
    configPath: first(args, 'config'),
  };
}

async function commandRun(args: Args): Promise<number> {
  const packsDirs = args.values.get('packs') ?? [];
  const tag = first(args, 'tag'), test = first(args, 'test'), all = args.flags.has('all'), file = first(args, 'tests-file');
  let tests: string[] | undefined;

  if (file) {
    if ((await fs.stat(file)).size > 2 * 1024 * 1024) { throw new Error('The selected-test file exceeds 2 MiB'); }

    const value: unknown = JSON.parse(await fs.readFile(file, 'utf8'));

    if (!Array.isArray(value) || !value.every(id => typeof id === 'string')) { throw new Error('--tests-file requires a JSON array of test identifiers'); }

    tests = value;
  }

  if (packsDirs.length === 0 || Number(tag !== undefined) + Number(test !== undefined) + Number(tests !== undefined) + Number(all) !== 1) {
    process.stderr.write('bc-bds run needs --packs and exactly one of --tag, --test, --tests-file or --all\n\n');
    process.stderr.write(USAGE);

    return EXIT.infrastructure;
  }

  const idle = number(args, 'idle');
  const timeout = number(args, 'timeout');
  const bds = versionOverride(args);
  const knownFailures = args.values.get('known-failure') ?? [];
  const events = args.flags.has('events'), abort = new AbortController();

  const emit = (value: Record<string, unknown>): void => { process.stdout.write(JSON.stringify({ schemaVersion: 1, ...value }) + '\n'); };

  const cancel = (): void => abort.abort();
  let controls: ReturnType<typeof createInterface> | undefined, release: (() => void) | undefined;

  if (events) {
    emit({ type: 'protocol', producer: '@bedrock-core/bds-runner', version: 1 });
    controls = createInterface({ input: process.stdin });
    controls.once('close', cancel);
    controls.on('line', (line) => { try { if (JSON.parse(line).type === 'cancel') { cancel(); } } catch { /* Unknown control input is ignored. */ } });
    process.once('SIGINT', cancel);
    process.once('SIGTERM', cancel);
  }

  try {
    const result = await runGameTests({
      packsDirs,
      tag,
      test,
      tests,
      all,
      signal: abort.signal,
      bdsVersion: bds.version,
      bdsChannel: bds.channel,
      configPath: bds.configPath,
      expectRegistered: number(args, 'expect-registered'),
      knownFailures,
      origin: first(args, 'origin'),
      port: number(args, 'port'),
      instance: first(args, 'instance'),
      idleMs: idle === undefined ? undefined : idle * 1000,
      wallMs: timeout === undefined ? undefined : timeout * 1000,
      fresh: args.flags.has('fresh'),
      offline: args.flags.has('offline'),
      keepAlive: args.flags.has('keep-alive'),
      debug: args.flags.has('debug') || first(args, 'debug-port') !== undefined || first(args, 'debug-timeout') !== undefined ? { port: number(args, 'debug-port'), timeoutMs: number(args, 'debug-timeout') === undefined ? undefined : number(args, 'debug-timeout')! * 1000 } : undefined,
      profile: args.flags.has('profile') || first(args, 'profile-dir') !== undefined ? { directory: first(args, 'profile-dir') } : undefined,
      allowScriptErrors: args.flags.has('allow-script-errors'),
      echo: !events && !args.flags.has('quiet'),
      onProgress: (message) => { if (events) { emit({ type: 'progress', message }); } else { process.stdout.write(`  ${message}\n`); } },
      onServerReady: events
        ? (server, directory): void => {
            server.stopGracefullyOnSignal = true;
            emit({ type: 'server.ready', directory });

            for (const line of server.transcript.split(/\r?\n/).filter(Boolean)) { emit({ type: 'log', line }); }

            release = server.onLine((line) => {
              emit({ type: 'log', line });

              for (const event of testEvents(line)) { emit({ ...event }); }
            });
          }
        : undefined,

      // Printed the moment the verdicts are in, so with --keep-alive the summary comes before the
      // server is handed over rather than after it is finally stopped.
      onResult: (r) => {
        if (events) {
          emit({ type: 'result', result: { summary: r.summary, logFile: r.logFile, durationMs: r.durationMs, bdsVersion: r.bdsVersion, profile: r.profile, regressions: r.regressions } });

          return;
        }

        process.stdout.write('\n');
        process.stdout.write(formatSummary({
          summary: r.summary,
          durationMs: r.durationMs,
          bdsVersion: r.bdsVersion,
          transcript: r.transcript,
          knownFailures,
        }));
        process.stdout.write(`\n  log: ${r.logFile}\n\n`);
      },
    });

    const jsonPath = first(args, 'json');

    if (jsonPath) {
      await fs.mkdir(path.dirname(path.resolve(jsonPath)), { recursive: true });
      await fs.writeFile(jsonPath, `${JSON.stringify({
        tag,
        bdsVersion: result.bdsVersion,
        durationMs: result.durationMs,
        profile: result.profile,
        verdicts: result.summary.verdicts,
        regressions: result.regressions,
        scriptErrors: result.summary.scriptErrors,
        infraError: result.summary.infraError,
      }, null, 2)}\n`);
    }

    if (result.summary.infraError) { return EXIT.infrastructure; }

    return result.regressions.length > 0 ? EXIT.testsFailed : EXIT.ok;
  } catch (error) {
    if (abort.signal.aborted) {
      if (events) { emit({ type: 'cancelled' }); }

      return 130;
    }

    if (events) { emit({ type: 'error', message: error instanceof Error ? error.message : String(error) }); }

    throw error;
  } finally {
    release?.(); controls?.off('close', cancel); controls?.close(); process.off('SIGINT', cancel); process.off('SIGTERM', cancel);
  }
}

const KB = 1024;
const MB = KB * 1024;

function bytes(value: number): string {
  if (value < KB) { return `${value} B`; }

  if (value < MB) { return `${(value / KB).toFixed(0)} KB`; }

  return `${(value / MB).toFixed(1)} MB`;
}

async function commandOptimize(args: Args): Promise<number> {
  const packsDir = first(args, 'packs');
  const outDir = first(args, 'out');

  if (!packsDir || !outDir) {
    process.stderr.write('bc-bds optimize needs both --packs and --out\n\n');
    process.stderr.write(USAGE);

    return EXIT.infrastructure;
  }

  const bds = versionOverride(args);
  const mode = first(args, 'mode');

  if (args.flags.has('mode') || (mode !== undefined && !['brpak', 'brarchive', 'unpacked'].includes(mode))) {
    throw new Error('--mode must be brpak, brarchive or unpacked');
  }

  const result = await optimizePacks({
    packsDir,
    outDir,
    mode: mode as OptimizeMode | undefined,
    unpack: args.flags.has('unpack'),
    echo: args.flags.has('verbose'),
    offline: args.flags.has('offline'),
    bdsVersion: bds.version,
    bdsChannel: bds.channel,
    configPath: bds.configPath,
    onProgress: message => process.stdout.write(`  ${message}\n`),
  });

  process.stdout.write('\n');

  for (const pack of result.packs) {
    const delta = pack.sizeBefore === 0
      ? ''
      : ` (${pack.sizeAfter <= pack.sizeBefore ? '−' : '+'}${
        Math.abs(100 - (pack.sizeAfter / pack.sizeBefore) * 100).toFixed(1)}%)`;

    process.stdout.write(`  ${pack.name} — ${bytes(pack.sizeBefore)} → ${bytes(pack.sizeAfter)}${delta}\n`);

    if (pack.statisticsAvailable) {
      process.stdout.write(pack.mode === 'brpak'
        ? `      ${pack.entries} BRPAK entries\n`
        : result.unpacked
          ? `      ${pack.entries} file(s) extracted, ${pack.copied} copied\n`
          : `      ${pack.entries} archived (${bytes(pack.bytesBefore)} → ${bytes(pack.bytesAfter)})`
            + `${pack.stubs > 0 ? `, ${pack.stubs} listed only` : ''}`
            + `, ${pack.copied} copied out\n`);
    }
  }

  process.stdout.write(`\n  ${result.mode}, BDS ${result.bdsVersion}, ${(result.durationMs / 1000).toFixed(1)}s → ${result.outDir}\n`);

  if (!result.unpacked) {
    process.stdout.write(result.mode === 'brpak'
      ? '  BRPAK output requires a client that supports this archive format.\n'
      : '  BRARCHIVE output requires a 1.26.40 or newer client.\n');
  }

  process.stdout.write('\n');

  return EXIT.ok;
}

async function commandFetch(args: Args): Promise<number> {
  const resolved = await resolveBds({
    ...versionOverride(args),
    onProgress: m => process.stdout.write(`  ${m}\n`),
  });

  process.stdout.write(
    `Bedrock Dedicated Server ${resolved.version} ready (${resolved.source}): ${resolved.dir}\n`,
  );

  return EXIT.ok;
}

/** Reports where the server will come from and what upstream currently offers. An unreachable index is an error. */
async function commandWhere(args: Args): Promise<number> {
  const override = versionOverride(args);
  const selected = resolveInstance(loadConfig(override), { instance: first(args, 'instance'), port: number(args, 'port') });
  const platform = platformKey();
  const config = override.configPath ?? findConfig();

  // A project with no config gets its build detected on the next run, so that is the build this
  // report is about. `where` works it out the same way and writes nothing: it reports, it does
  // not decide.
  const canDetect = config === undefined && override.version === undefined && override.channel === undefined
    && !process.env.BC_BDS_PATH && !process.env.BC_BDS_VERSION && !process.env.BC_BDS_CHANNEL;
  const detected = canDetect
    ? await detectPin(projectRoot(), platform).catch(() => undefined)
    : undefined;

  const pinned = detected === undefined
    ? pinnedVersion(override)
    : { version: detected.version, channel: detected.channel };

  process.stdout.write(`selected: ${pinned.version} (${pinned.channel}, ${platform})\n`);
  process.stdout.write(`config:   ${config ?? 'none found'}\n`);

  if (canDetect) {
    process.stdout.write(detected === undefined
      ? 'detected: nothing — no manifest declares min_engine_version, so the newest stable build is used\n'
      : `detected: min_engine_version ${detected.floor} in ${detected.manifests} manifest(s);`
        + ` ${CONFIG_FILE} is written on the next run\n`);
  }

  process.stdout.write(`project:  ${projectRoot()}\n`);

  if (process.env.BC_BDS_PATH) {
    const external = await resolveBds({ ...override, offline: true });

    process.stdout.write(`override: BC_BDS_PATH=${external.dir}\n`);
    process.stdout.write(`server:   ${serverDir(path.basename(external.dir), selected.instance)}\n`);
    process.stdout.write(`ports:    ${selected.port}/${selected.port + 1} (UDP)\n`);
    process.stdout.write(`schema:   ${schemaFile()}\n`);

    return EXIT.ok;
  }

  const index = await fetchIndex(platform);
  const { current: latest, versions: published } = channelOf(index, pinned.channel);
  const target = pinned.version === LATEST ? latest : pinned.version;

  const cache = cacheDir(target, platform);

  // The schema needs the server's own server.properties, so it can be refreshed here only when the
  // build is already cached.
  const cached = await fs.access(path.join(cache, serverExecutable())).then(() => true, () => false);

  if (cached) { await writeConfigSchema(cache, target, schemaFile()); }

  process.stdout.write(`resolved: ${target}\n`);
  process.stdout.write(`cache:    ${cache}${cached ? '' : ' (not downloaded yet)'}\n`);
  process.stdout.write(`server:   ${serverDir(target, selected.instance)}\n`);
  process.stdout.write(`ports:    ${selected.port}/${selected.port + 1} (UDP)\n`);
  process.stdout.write(`schema:   ${schemaFile()}${cached ? '' : ' (written on first fetch)'}\n`);
  process.stdout.write(`\nupstream: stable ${index.stable}, preview ${index.preview} `);
  process.stdout.write(`(${index.versions.length} stable and ${index.previewVersions.length} preview builds indexed)\n`);

  if (pinned.version !== LATEST && latest !== pinned.version) {
    process.stdout.write(`\nA newer ${pinned.channel} build is available: ${latest}.\n`);
    process.stdout.write(`Set "version" in ${config ?? `a ${CONFIG_FILE} in ${projectRoot()}`}, `);
    process.stdout.write('or pass --bds-version.\n');
  }

  if (pinned.version !== LATEST && !published.includes(pinned.version)) {
    process.stdout.write(`\nWARNING: ${pinned.version} is not a published ${pinned.channel} build — check the pin and channel.\n`);
  }

  return EXIT.ok;
}

export async function main(argv: string[]): Promise<number> {
  if (argv[0] === '--help' || argv[0] === '-h' || argv[1] === '--help') {
    process.stdout.write(USAGE);

    return EXIT.ok;
  }

  const args = parseArgs(argv);

  switch (args.command) {
    case 'capabilities':
      process.stdout.write(JSON.stringify({ schemaVersion: 1, producer: '@bedrock-core/bds-runner', events: true, singleTest: true, selectedTests: true, cancellation: true }) + '\n');

      return EXIT.ok;
    case 'run': return commandRun(args);
    case 'optimize': return commandOptimize(args);
    case 'fetch': return commandFetch(args);
    case 'where': return commandWhere(args);
    default:
      process.stdout.write(USAGE);

      return args.command === 'help' ? EXIT.ok : EXIT.infrastructure;
  }
}

export async function runCli(): Promise<void> {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`\nbc-bds failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = EXIT.infrastructure;
  }
}

if (import.meta.main) { await runCli(); }
