const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const manifest = require('../package.json');
const destination = path.join(root, 'dist', manifest.productName + '-' + manifest.version);

if (process.platform !== 'win32') throw new Error('This package target requires Windows.');

const runtime = require('electron');
if (!fs.existsSync(runtime)) throw new Error('Unable to locate the Electron runtime.');

if (fs.existsSync(destination)) {
  const installed = path.join(destination, 'resources', 'app', 'package.json');
  if (!fs.existsSync(installed) || JSON.parse(fs.readFileSync(installed, 'utf8')).name !== manifest.name) {
    throw new Error('dist already contains another package with the same name.');
  }
}

const dist = path.dirname(destination);
fs.mkdirSync(dist, { recursive: true });
const stage = fs.mkdtempSync(path.join(dist, '.stage-'));
const backup = path.join(dist, path.basename(stage).replace('.stage-', '.previous-'));
if (![stage, backup, destination].every(target => path.dirname(target) === dist && path.isAbsolute(target))) {
  throw new Error('Windows package paths must stay inside dist.');
}

async function packageWindows() {
try {
  fs.cpSync(path.dirname(runtime), stage, { recursive: true });
  const executable = path.join(stage, manifest.productName + '.exe');
  fs.renameSync(path.join(stage, path.basename(runtime)), executable);
  const { rcedit } = await import('rcedit');
  await rcedit(executable, {
    icon: path.join(root, 'ui', 'icon.ico'),
    'file-version': manifest.version,
    'product-version': manifest.version,
    'version-string': {
      ProductName: manifest.productName,
      FileDescription: manifest.productName,
      CompanyName: '外包AI',
      InternalName: manifest.name,
      OriginalFilename: manifest.productName + '.exe',
      LegalCopyright: manifest.productName,
    },
  });
  const packagedSource = path.join(stage, 'resources', 'app');
  fs.mkdirSync(packagedSource, { recursive: true });
  for (const name of ['package.json', 'src', 'ui', 'mobile']) {
    fs.cpSync(path.join(root, name), path.join(packagedSource, name), { recursive: true });
  }
  for (const name of Object.keys(manifest.dependencies)) {
    fs.cpSync(path.join(root, 'node_modules', name), path.join(packagedSource, 'node_modules', name), { recursive: true });
  }
  fs.mkdirSync(path.join(packagedSource, 'native', 'bin'), { recursive: true });
  fs.copyFileSync(path.join(root, 'native', 'bin', 'WaibaoAudioCapture.exe'),
    path.join(packagedSource, 'native', 'bin', 'WaibaoAudioCapture.exe'));
  fs.copyFileSync(path.join(root, 'README.md'), path.join(stage, 'README.md'));
  if (fs.existsSync(destination)) fs.renameSync(destination, backup);
  try {
    fs.renameSync(stage, destination);
  } catch (error) {
    if (fs.existsSync(backup)) fs.renameSync(backup, destination);
    throw error;
  }
  fs.rmSync(backup, { recursive: true, force: true });
  console.log(path.join(destination, manifest.productName + '.exe'));
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
}

packageWindows().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
