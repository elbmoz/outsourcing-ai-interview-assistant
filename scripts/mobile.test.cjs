const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { createMobileService } = require('../src/mobile');

const baseFor = status => 'http://127.0.0.1:' + new URL(status.urls[0]).port;
const post = (base, route, body, cookie) => fetch(base + route, {
  method: 'POST',
  headers: { Origin: base, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
  body: JSON.stringify(body),
});

test('remembered pairing survives restart and captures require desktop selection', async t => {
  const parent = path.resolve(os.tmpdir());
  const directory = await fs.mkdtemp(path.join(parent, 'practice-mobile-test-'));
  const actions = [];
  let server = createMobileService({ directory, onAction: action => actions.push(action) });
  t.after(async () => {
    await server.stop();
    if (path.dirname(directory) === parent && path.basename(directory).startsWith('practice-mobile-test-')) {
      await fs.rm(directory, { force: true, recursive: true });
    }
  });
  const started = await server.start();
  const base = baseFor(started);
  const home = await fetch(base);
  assert.match(await home.text(), /外包AI面试助手/);
  assert.match(home.headers.get('content-security-policy'), /img-src 'self'/);
  const icon = await fetch(base + '/icon.png');
  assert.equal(icon.headers.get('content-type'), 'image/png');
  assert.ok((await icon.arrayBuffer()).byteLength > 1000);
  const paired = await post(base, '/api/pair', { pin: started.pin });
  assert.equal(paired.status, 200);
  assert.match(paired.headers.get('set-cookie'), /Max-Age=2592000/);
  const cookie = paired.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^waibao_ai_companion=/);
  const token = cookie.split('=')[1];
  const disk = await fs.readFile(path.join(directory, 'mobile-pairing.json'), 'utf8');
  assert.equal(disk.includes(token), false);
  assert.equal(JSON.parse(disk).sessions.length, 1);

  server.update({ active: true, mode: 'vision', turns: [], captureReady: false });
  assert.equal((await post(base, '/api/action', { type: 'screenshot' }, cookie)).status, 409);
  assert.equal(actions.length, 0);
  server.update({
    active: true, mode: 'vision', turns: [], captureReady: true,
    screenshotCacheCount: 3, autoScreenshot: true, audioActive: false, selectedQuestionId: 'question-2',
    credentials: 'never projected',
  });
  assert.equal((await post(base, '/api/action', { type: 'screenshot-cache' }, cookie)).status, 204);
  assert.equal((await post(base, '/api/action', { type: 'screenshot' }, cookie)).status, 204);
  assert.deepEqual(actions, [{ type: 'screenshot-cache' }, { type: 'screenshot' }]);
  const shared = await fetch(base + '/api/session', { headers: { Cookie: cookie } }).then(response => response.json());
  assert.equal(shared.state.captureReady, true);
  assert.equal(shared.state.screenshotCacheCount, 3);
  assert.equal(shared.state.autoScreenshot, true);
  assert.equal(shared.state.selectedQuestionId, 'question-2');
  assert.equal(shared.state.credentials, undefined);
  server.update({ active: true, paused: true, captureReady: true, turns: [] });
  assert.equal((await post(base, '/api/action', { type: 'screenshot' }, cookie)).status, 409);
  await server.stop();

  server = createMobileService({ directory });
  const reopened = await server.start();
  assert.equal(baseFor(reopened), base);
  assert.equal((await fetch(base + '/api/session', { headers: { Cookie: cookie } })).status, 200);
  const legacyCookie = cookie.replace('waibao_ai_companion=', 'mianshi_companion=');
  assert.equal((await fetch(base + '/api/session', { headers: { Cookie: legacyCookie } })).status, 200);
  await server.resetPairings();
  assert.equal((await fetch(base + '/api/session', { headers: { Cookie: cookie } })).status, 401);
  await assert.rejects(fs.stat(path.join(directory, 'mobile-pairing.json')), { code: 'ENOENT' });
});

test('occupied remembered port falls back and ephemeral sessions expire at stop', async t => {
  const parent = path.resolve(os.tmpdir());
  const directory = await fs.mkdtemp(path.join(parent, 'practice-mobile-port-'));
  let server = createMobileService({ directory });
  let blocker;
  t.after(async () => {
    await server.stop();
    if (blocker?.listening) await new Promise(resolve => blocker.close(resolve));
    if (path.dirname(directory) === parent && path.basename(directory).startsWith('practice-mobile-port-')) {
      await fs.rm(directory, { force: true, recursive: true });
    }
  });
  const first = await server.start();
  const port = Number(new URL(first.urls[0]).port);
  await server.stop();
  blocker = http.createServer();
  blocker.listen(port, '0.0.0.0');
  await once(blocker, 'listening');
  server = createMobileService({ directory });
  const fallback = await server.start();
  assert.notEqual(Number(new URL(fallback.urls[0]).port), port);
  assert.equal(JSON.parse(await fs.readFile(path.join(directory, 'mobile-pairing.json'), 'utf8')).port,
    Number(new URL(fallback.urls[0]).port));
  await server.stop();

  server = createMobileService();
  const ephemeral = await server.start();
  const base = baseFor(ephemeral);
  const pair = await post(base, '/api/pair', { pin: ephemeral.pin });
  assert.match(pair.headers.get('set-cookie'), /Max-Age=21600/);
  const cookie = pair.headers.get('set-cookie').split(';')[0];
  await server.stop();
  const next = await server.start();
  assert.equal((await fetch(baseFor(next) + '/api/session', { headers: { Cookie: cookie } })).status, 401);
});
