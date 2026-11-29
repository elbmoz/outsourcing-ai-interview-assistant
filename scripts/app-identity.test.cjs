const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { prepareDataDirectory, DATA_DIRECTORY_NAME } = require('../src/app-identity');

function sandbox(t) {
  const parent = path.resolve(os.tmpdir());
  const base = fs.mkdtempSync(path.join(parent, 'waibao-identity-'));
  t.after(() => {
    if (path.dirname(base) === parent && path.basename(base).startsWith('waibao-identity-')) {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
  return base;
}

test('first launch creates an independent application profile', t => {
  const base = sandbox(t);
  const directory = prepareDataDirectory(base);
  assert.equal(directory, path.join(base, DATA_DIRECTORY_NAME));
  assert.equal(fs.statSync(directory).isDirectory(), true);
});

test('upgrade retains credentials and encryption state without recopying cleared data', t => {
  const base = sandbox(t);
  const legacy = path.join(base, 'InterviewStudio');
  fs.mkdirSync(path.join(legacy, 'history'), { recursive: true });
  for (const name of ['settings.json', 'Local State', 'mobile-pairing.json', 'history/session.json']) {
    fs.writeFileSync(path.join(legacy, name), Buffer.from('existing-' + name));
  }
  fs.mkdirSync(path.join(legacy, 'Cache'));
  fs.writeFileSync(path.join(legacy, 'Cache', 'temporary'), 'discardable');
  const directory = prepareDataDirectory(base);
  for (const name of ['settings.json', 'Local State', 'mobile-pairing.json', 'history/session.json']) {
    assert.deepEqual(fs.readFileSync(path.join(directory, name)), fs.readFileSync(path.join(legacy, name)));
  }
  assert.equal(fs.existsSync(path.join(directory, 'Cache')), false);
  assert.equal(fs.existsSync(legacy), true);
  fs.rmSync(path.join(directory, 'settings.json'));
  assert.equal(prepareDataDirectory(base), directory);
  assert.equal(fs.existsSync(path.join(directory, 'settings.json')), false);
});

test('an explicit testing profile remains isolated from migration', t => {
  const base = sandbox(t);
  const legacy = path.join(base, 'InterviewStudio');
  fs.mkdirSync(legacy);
  fs.writeFileSync(path.join(legacy, 'settings.json'), 'existing');
  const override = path.join(base, 'explicit');
  assert.equal(prepareDataDirectory(base, override), override);
  assert.equal(fs.existsSync(path.join(override, 'settings.json')), false);
  assert.equal(fs.existsSync(path.join(base, DATA_DIRECTORY_NAME)), false);
});
