import { spawn as spawnChild } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nbt from 'prismarine-nbt';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cacheDir, serverExecutable } from '../bds/paths.ts';
import { main } from '../cli.ts';
import { runGameTests } from '../run.ts';
import { BdsServer } from '../server/process.ts';

vi.mock('node:child_process', async (load) => {
  const actual = await load<typeof import('node:child_process')>();

  return { ...actual, spawn: vi.fn(actual.spawn) };
});

const fake = fileURLToPath(new URL('./fixtures/server.ts', import.meta.url));
const version = '1.2.3.4';
let root: string, pack: string, config: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'runner-flow-'));
  pack = path.join(root, 'BP');
  config = path.join(root, 'bds-runner.json');
  vi.stubEnv('BC_BDS_HOME', path.join(root, '.bds'));
  vi.stubEnv('BC_BDS_PATH', '');
  vi.stubEnv('BC_BDS_VERSION', version);
  vi.stubEnv('BC_BDS_CHANNEL', 'stable');
  const cache = cacheDir(version);

  await fs.mkdir(cache, { recursive: true });
  await fs.mkdir(pack);
  await fs.writeFile(config, JSON.stringify({ version, instance: 'fixture' }));
  await fs.writeFile(path.join(cache, serverExecutable()), 'test executable');
  await fs.writeFile(path.join(cache, 'server.properties'), 'view-distance=6\n');
  const seed = nbt.writeUncompressed({ type: 'compound', name: '', value: {} }, 'little');
  const header = Buffer.alloc(8);

  header.writeUInt32LE(10);
  header.writeUInt32LE(seed.length, 4);
  await fs.writeFile(path.join(cache, 'seed.dat'), Buffer.concat([header, seed]));
  await fs.writeFile(path.join(pack, 'manifest.json'), JSON.stringify({
    header: { uuid: 'fixture-id', name: 'Test fixture', version: [1, 0, 0] }, modules: [{ type: 'data' }],
  }));
  const { spawn } = await vi.importActual<typeof import('node:child_process')>('node:child_process');

  vi.mocked(spawnChild).mockImplementation((_exe, _args, options) => spawn(process.execPath, [fake], options));
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

function args(...selection: string[]): string[] {
  return ['run', '--config', config, '--offline', '--packs', pack, '--quiet', ...selection];
}

it('bootstraps once, profiles selected tests and returns the CLI exit codes and JSON report', async () => {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const json = path.join(root, 'result.json');
  const selected = path.join(root, 'selected.json');

  await fs.writeFile(selected, JSON.stringify(['fixture:one', 'fixture:two']));
  expect(await main(args('--tests-file', selected, '--profile-dir', path.join(root, 'captures'), '--json', json))).toBe(0);
  const result = JSON.parse(await fs.readFile(json, 'utf8'));

  expect(result.verdicts).toEqual([{ id: 'fixture:one', outcome: 'pass' }, { id: 'fixture:two', outcome: 'pass' }]);
  expect(await fs.readFile(result.profile.cpuProfiles[0], 'utf8')).toBe('fixture');
  expect(await main(args('--tag', 'failure'))).toBe(1);
  expect(await main(args('--tag', 'failure', '--known-failure', 'fixture:one'))).toBe(0);
  expect(await main(args('--tag', 'pass', '--expect-registered', '2'))).toBe(2);
  expect(await main(args('--tag', 'crash'))).toBe(2);
  const logs = await fs.readdir(path.join(root, '.bds/logs'));

  expect(logs.filter(file => file.endsWith('.bootstrap'))).toHaveLength(1);
}, 20_000);

it('returns a failing result when the execution deadline expires with missing verdicts', async () => {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  expect(await main(args('--tag', 'idle', '--timeout', '0.1'))).toBe(1);
});

it.each(['--timeout', '--idle'])('ignores a late pass during profile collection after %s', async (limit) => {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const json = path.join(root, 'result.json');

  expect(await main(args('--tag', 'late', limit, '0.1', '--profile', '--json', json))).toBe(1);
  const result = JSON.parse(await fs.readFile(json, 'utf8'));

  expect(result.verdicts).toMatchObject([{ id: 'fixture:one', outcome: 'fail' }]);
  expect(result.profile.diagnostics).toHaveLength(1);
});

it('retains the profile transcript and reports uncaught errors during capture', async () => {
  const result = await runGameTests({ packsDirs: pack, configPath: config, offline: true, tag: 'captureerror', profile: true });

  expect(result.transcript).toContain('Diagnostics capture stopped');
  expect(result.summary.passed).toBe(1);
  expect(result.summary.infraError).toContain('1 uncaught script error');
});

it('gives each selected test its own idle window within the shared deadline', async () => {
  const result = await runGameTests({
    packsDirs: pack, configPath: config, offline: true, tests: ['fixture:one', 'fixture:two'],
    idleMs: 100, wallMs: 400,
    onServerReady: () => new Promise(resolve => setTimeout(resolve, 150)),
  });

  expect(result.summary.passed).toBe(2);
  expect(result.summary.infraError).toBeNull();
});

it('preserves the cancellation reason during debugger attachment and releases the instance', async () => {
  const controller = new AbortController();
  const reason = new Error('debug session cancelled');
  const options = { packsDirs: pack, configPath: config, offline: true, tag: 'pass' };

  await expect(runGameTests({
    ...options, signal: controller.signal, debug: { timeoutMs: 2000 },
    onProgress(message) {
      if (message.includes('debugger waiting')) { setImmediate(() => controller.abort(reason)); }
    },
  })).rejects.toBe(reason);
  expect((await runGameTests(options)).summary.passed).toBe(1);
});

it('does not publish a result when cancelled while collecting native captures', async () => {
  const controller = new AbortController();
  const reason = new Error('capture cancelled');
  const onResult = vi.fn();

  await expect(runGameTests({
    packsDirs: pack, configPath: config, offline: true, tag: 'pass', profile: true,
    signal: controller.signal, onResult,
    onServerReady(server) {
      server.onLine((line) => {
        if (line.includes('Profiler stopped')) { controller.abort(reason); }
      });
    },
  })).rejects.toBe(reason);
  expect(onResult).not.toHaveBeenCalled();
});

it('stops a cancelled server and releases the instance for a retry', async () => {
  const controller = new AbortController();
  const options = { packsDirs: pack, configPath: config, offline: true, tag: 'pass' };

  await expect(runGameTests({ ...options, signal: controller.signal, onServerReady: () => controller.abort(new Error('cancel test')) }))
    .rejects.toThrow('cancel test');
  expect((await runGameTests(options)).summary.passed).toBe(1);
});

it('reports a spawn failure immediately and releases its process listeners', async () => {
  const { spawn } = await vi.importActual<typeof import('node:child_process')>('node:child_process');

  vi.mocked(spawnChild).mockImplementation(spawn);
  const count = process.listenerCount('SIGINT');
  const server = new BdsServer({ serverDir: root, logFile: path.join(root, 'start.log') });

  await expect(server.start()).rejects.toMatchObject({ code: 'ENOENT' });
  await server.dispose();
  expect(process.listenerCount('SIGINT')).toBe(count);
});

it.each([
  ['run', '--offlne'], ['run', '--idle'], ['fetch', '--instance', 'unused'],
  ['optimize', '--mode', 'brpak', '--mode', 'brarchive'], ['capabilities', 'unexpected'],
])('rejects invalid arguments before running %s %s', async (...argv) => {
  await expect(main(argv)).rejects.toThrow(/unknown option|requires a value|only be specified once/i);
});
