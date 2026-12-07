/**
 * Removes what an install or a build regenerates in this repository: the dependency tree,
 * compiled output, and the unpacked Bedrock server.
 *
 *   yarn clean
 *
 * Sources, configuration and anything git tracks are never touched.
 */
import { readdirSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Directory names a tool here rewrites from scratch, wherever they appear. */
const DISPOSABLE = new Set(['node_modules', 'dist', 'coverage', '.cache', '.bds']);

/** Never descended into: it holds the repository itself, not anything regenerable. */
const SKIP = new Set(['.git']);

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

let removed = 0;

function drop(target: string): void {
  rmSync(target, { recursive: true, force: true });
  console.info(`removed ${relative(root, target)}`);
  removed++;
}

/** Depth-first, and a disposable directory is dropped whole rather than walked into. */
function sweep(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const target = join(dir, entry.name);

    if (entry.isDirectory()) {
      if (SKIP.has(entry.name)) { continue; }

      if (DISPOSABLE.has(entry.name)) { drop(target); continue; }

      sweep(target);
    }
  }
}

sweep(root);

console.info(removed === 0 ? 'nothing to remove' : `${removed} ${removed === 1 ? 'path' : 'paths'} removed`);
