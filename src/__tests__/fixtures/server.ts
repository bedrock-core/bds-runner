import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

mkdirSync('worlds/bc-test', { recursive: true });
const world = 'worlds/bc-test/level.dat';

if (!existsSync(world)) { copyFileSync('seed.dat', world); }

console.info('Experiment(s) active: gtst');
console.info('Server started.');
const input = createInterface({ input: process.stdin });
let captureError = false;

input.on('line', (command) => {
  const tag = command.match(/run gametest runset (\w+)$/)?.[1];

  if (tag) {
    console.info(`Running 1 tests with tag '${tag}'...`);

    if (tag === 'crash') { process.exit(1); }

    if (tag === 'idle') { return; }

    captureError = tag === 'captureerror';
    console.info('onTestStructureLoaded: fixture:one');

    if (tag === 'late') {
      setTimeout(() => console.info('onTestPassed: fixture:one'), 250);

      return;
    }

    console.info(tag === 'failure' ? 'onTestFailed: fixture:one - wrong block' : 'onTestPassed: fixture:one');
  }

  const test = command.match(/run gametest run (\S+)$/)?.[1];

  if (test) { console.info(`onTestPassed: ${test}`); }

  if (command === 'script profiler stop' || command === 'script diagnostics stopcapture') {
    const cpu = command === 'script profiler stop';
    const file = cpu ? 'logs/test.cpuprofile' : 'logs/test.mcstats';

    if (cpu && captureError) { console.info('[20:00:00 ERROR] [Scripting] [fixture] TypeError: during capture'); }

    mkdirSync('logs', { recursive: true });
    writeFileSync(file, 'fixture');
    console.info(`${cpu ? 'Profiler stopped. Profile saved to' : 'Diagnostics capture stopped - saved to'} '${file}'`);
  }

  if (command === 'stop') { input.close(); process.stdin.destroy(); }
});
