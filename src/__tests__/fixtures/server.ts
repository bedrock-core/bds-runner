import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

mkdirSync('worlds/bc-test', { recursive: true });
const world = 'worlds/bc-test/level.dat';

if (!existsSync(world)) { copyFileSync('seed.dat', world); }

console.info('Experiment(s) active: gtst');
console.info('Server started.');
const input = createInterface({ input: process.stdin });

input.on('line', (command) => {
  const tag = command.match(/run gametest runset (\w+)$/)?.[1];

  if (tag) {
    console.info(`Running 1 tests with tag '${tag}'...`);

    if (tag === 'crash') { process.exit(1); }

    if (tag === 'idle') { return; }

    console.info('onTestStructureLoaded: fixture:one');
    console.info(tag === 'failure' ? 'onTestFailed: fixture:one - wrong block' : 'onTestPassed: fixture:one');
  }

  const test = command.match(/run gametest run (\S+)$/)?.[1];

  if (test) { console.info(`onTestPassed: ${test}`); }

  if (command === 'script profiler stop' || command === 'script diagnostics stopcapture') {
    const cpu = command === 'script profiler stop';
    const file = cpu ? 'logs/test.cpuprofile' : 'logs/test.mcstats';

    mkdirSync('logs', { recursive: true });
    writeFileSync(file, 'fixture');
    console.info(`${cpu ? 'Profiler stopped. Profile saved to' : 'Diagnostics capture stopped - saved to'} '${file}'`);
  }

  if (command === 'stop') { input.close(); process.stdin.destroy(); }
});
