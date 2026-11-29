const { readdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

for (const directory of ['src', 'ui', 'mobile', 'scripts']) {
  for (const file of readdirSync(directory)) {
    if (!/\.(?:js|cjs|mjs)$/.test(file)) continue;
    const result = spawnSync(process.execPath, ['--check', resolve(directory, file)], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}

console.log('Desktop, renderer and mobile JavaScript syntax passed.');
