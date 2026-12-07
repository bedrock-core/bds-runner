import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { main } from '../../cli.ts';
import { cacheDir, serverExecutable } from '../paths.ts';
import { resolveBds } from '../resolve.ts';

const archive = await fs.readFile(new URL('./fixtures/server.zip', import.meta.url));
const version = '1.26.40.8';
const preview = '1.26.70.23';
const index = { stable: version, versions: [version], preview, preview_versions: [preview] };
const download = 'https://downloads.example.invalid/server.zip';
const checksum = createHash('sha1').update(archive).digest('hex');
let root: string, cwd: string, hash: string;
const fetchFixture = vi.fn(async (url: string) => {
  if (url.endsWith('/versions.json')) { return Response.json({ windows: index, linux: index }); }

  if (url === download) { return new Response(new Uint8Array(archive)); }

  return Response.json({ download_url: download, sha1: hash, size_in_bytes: archive.length });
});

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'runner-resolve-'));
  cwd = process.cwd();
  process.chdir(root);
  hash = checksum;
  fetchFixture.mockClear();
  vi.stubGlobal('fetch', fetchFixture);

  for (const key of ['BC_BDS_PATH', 'BC_BDS_HOME', 'BC_BDS_VERSION', 'BC_BDS_CHANNEL']) { vi.stubEnv(key, undefined); }

  await fs.writeFile('package.json', '{}');
  await fs.writeFile('manifest.json', JSON.stringify({ header: { min_engine_version: [1, 26, 40] } }));
});

afterEach(async () => {
  process.chdir(cwd);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

it('detects an unconfigured project, verifies and extracts its build, then reuses it offline', async () => {
  const resolved = await resolveBds();

  expect(resolved).toEqual({ dir: cacheDir(version), source: 'download', version });
  expect(JSON.parse(await fs.readFile('bds-runner.json', 'utf8'))).toMatchObject({ version, channel: 'stable' });
  expect(await fs.readFile(path.join(resolved.dir, serverExecutable()), 'utf8')).toBe('test fixture');
  fetchFixture.mockClear();
  expect((await resolveBds({ offline: true })).source).toBe('cache');
  expect(fetchFixture).not.toHaveBeenCalled();
});

it('honors an explicit channel consistently across where and fetch', async () => {
  vi.stubEnv('BC_BDS_CHANNEL', 'preview');
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);

  expect(await main(['where'])).toBe(0);
  expect(output.mock.calls.flat().join('')).toContain(`resolved: ${preview}`);
  expect(await main(['fetch'])).toBe(0);
  expect(await fs.readFile(path.join(cacheDir(preview), serverExecutable()), 'utf8')).toBe('test fixture');
  await expect(fs.stat('bds-runner.json')).rejects.toMatchObject({ code: 'ENOENT' });
});

it('cleans up a checksum failure and allows a clean retry', async () => {
  hash = '0'.repeat(40);
  await expect(resolveBds({ version })).rejects.toThrow('checksum mismatch');
  expect(await fs.readdir(path.dirname(cacheDir(version)))).toEqual([]);
  hash = checksum;
  expect((await resolveBds({ version })).source).toBe('download');
});

it('reports cold and unpinned offline runs without probing the network', async () => {
  await expect(resolveBds({ offline: true })).rejects.toThrow('latest');
  await expect(resolveBds({ version, offline: true })).rejects.toThrow('not in the cache');
  expect(fetchFixture).not.toHaveBeenCalled();
});

it('reports the external server and matching instance path without consulting the index', async () => {
  const external = path.join(root, 'External BDS');

  await fs.mkdir(external);
  await fs.writeFile(path.join(external, serverExecutable()), 'fixture');
  await fs.writeFile(path.join(external, 'server.properties'), 'view-distance=6');
  vi.stubEnv('BC_BDS_PATH', external);
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);

  expect(await main(['where'])).toBe(0);
  expect(output.mock.calls.flat().join('')).toContain(path.join(root, '.bds/server/External BDS'));
  expect(fetchFixture).not.toHaveBeenCalled();
});
