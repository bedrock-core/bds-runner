import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const { name, version }: { name: string; version: string } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const options = { shell: process.platform === 'win32', encoding: 'utf8' as const };
const versions: string[] = JSON.parse(execFileSync('npm', ['view', name, 'versions', '--json'], options));

if (!versions.includes(version)) {
  execFileSync('npm', ['publish'], { ...options, stdio: 'inherit' });
}
