const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../ui/capture.js'), 'utf8')
  .replace('export class ScreenshotSession', 'globalThis.ScreenshotSession = class ScreenshotSession');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function frame(data = 'screen', luminance = 100) {
  return { data, fingerprint: { width: 1200, height: 750, pixels: Array(100).fill(luminance) } };
}

function harness({ auto = false } = {}) {
  let take = async () => frame();
  let select = async id => ({ id, name: id });
  let calls = 0;
  let timerId = 0;
  let screenshot;
  const timers = new Map();
  const errors = [];
  const paints = [];
  const requests = [];
  const settings = { practice: {
    autoScreenshot: auto, jpegQuality: 80, screenshotIntervalSec: 5, screenshotChangeThreshold: 0.015,
  } };
  const session = {
    record: { mode: 'vision' }, paused: false,
    ask(question, images) {
      const turn = { status: 'streaming' };
      requests.push({ question, images: [...images], turn });
      return turn;
    },
  };
  const context = {
    window: { practice: { capture: {
      take: (...args) => { calls += 1; return take(...args); },
      select: id => select(id),
      release: async () => {},
    } } },
    crypto: { randomUUID },
    setTimeout: callback => { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id),
  };
  vm.runInNewContext(source, context, { filename: 'ui/capture.js' });
  screenshot = new context.ScreenshotSession({
    getSession: () => session,
    getSettings: () => settings,
    onChange: () => paints.push([...screenshot.attachments].map(image => image.data)),
    onError: error => errors.push(error.message),
  });
  screenshot.source = { id: 'screen:one', name: 'Practice screen' };
  return {
    screenshot, session, settings, requests, errors, paints, timers,
    setTake: fn => { take = fn; },
    setSelect: fn => { select = fn; },
    get calls() { return calls; },
    images: () => [...screenshot.attachments].map(image => image.data),
  };
}

test('a successful manual answer clears its own images and preserves images added while streaming', async () => {
  const h = harness();
  h.screenshot.addImage('cached', 'Cached image');
  h.setTake(async () => frame('sent-screen'));
  assert.equal(await h.screenshot.capture(true, 'Question'), true);
  assert.deepEqual(h.requests[0].images, ['cached', 'sent-screen']);
  assert.deepEqual(h.images(), ['cached']);
  h.screenshot.addImage('added-later', 'New image');
  h.requests[0].turn.status = 'done';
  h.screenshot.sync();
  assert.deepEqual(h.images(), ['added-later']);
  assert.deepEqual(h.paints.at(-1), ['added-later']);
});

for (const status of ['error', 'saved', 'stopped']) {
  test(`an asynchronous ${status} answer retains the captured frame and repaints the cache`, async () => {
    const h = harness();
    h.screenshot.addImage('cached', 'Cached image');
    h.setTake(async () => frame('retry-screen'));
    await h.screenshot.capture(true);
    const before = h.paints.length;
    h.requests[0].turn.status = status;
    h.screenshot.sync();
    assert.deepEqual(h.images(), ['cached', 'retry-screen']);
    assert.ok(h.paints.length > before, 'restored image must notify the attachment renderer');
    assert.deepEqual(h.paints.at(-1), ['cached', 'retry-screen']);
    assert.equal(h.errors.length, 1);
    h.screenshot.sync();
    assert.equal(h.errors.length, 1, 'failure must be reported once');
  });
}

test('an unrelated automatic answer cannot clear images retained after a failed manual answer', async () => {
  const h = harness();
  h.screenshot.addImage('cached', 'Cached image');
  h.setTake(async () => frame('manual-screen'));
  await h.screenshot.capture(true);
  h.requests[0].turn.status = 'error';
  h.screenshot.sync();
  h.settings.practice.autoScreenshot = true;
  h.screenshot.autoBlocked = false;
  h.setTake(async () => frame('automatic-screen', 200));
  await h.screenshot.tick();
  assert.deepEqual(h.requests[1].images, ['automatic-screen']);
  h.requests[1].turn.status = 'done';
  h.screenshot.sync();
  assert.deepEqual(h.images(), ['cached', 'manual-screen']);
});

test('a cancelled automatic capture cannot block or report an error in a replacement session', async () => {
  const h = harness({ auto: true });
  const pending = deferred();
  h.setTake(() => pending.promise);
  const work = h.screenshot.tick();
  h.screenshot.reset();
  h.session.record = { mode: 'vision' };
  await h.screenshot.select({ id: 'screen:replacement' });
  pending.reject(new Error('Old source cancelled'));
  await work;
  assert.deepEqual(h.errors, []);
  assert.equal(h.screenshot.autoBlocked, false);
  assert.equal(h.screenshot.source.id, 'screen:replacement');
  assert.equal(h.screenshot.state().autoScreenshot, true);
});

test('a cancelled manual capture returns without surfacing a stale error or submitting a question', async () => {
  const h = harness();
  const pending = deferred();
  h.setTake(() => pending.promise);
  const work = h.screenshot.capture(true);
  h.screenshot.reset();
  h.session.record = null;
  pending.reject(new Error('Old source cancelled'));
  assert.equal(await work, false);
  assert.deepEqual(h.errors, []);
  assert.equal(h.requests.length, 0);
  assert.deepEqual(h.images(), []);
});

test('a delayed source selection cannot restore a released source after reset', async () => {
  const h = harness({ auto: true });
  const pending = deferred();
  h.setSelect(() => pending.promise);
  const work = h.screenshot.select({ id: 'screen:old' });
  h.screenshot.reset();
  const paintsAfterReset = h.paints.length;
  pending.resolve({ id: 'screen:old', name: 'Old screen' });
  assert.equal(await work, false);
  assert.equal(h.screenshot.source, null);
  assert.equal(h.screenshot.state().captureReady, false);
  assert.equal(h.screenshot.state().autoScreenshot, false);
  assert.equal(h.paints.length, paintsAfterReset, 'stale selection must not publish readiness');
});

test('an older delayed selection cannot overwrite a replacement session source', async () => {
  const h = harness({ auto: true });
  const pending = deferred();
  h.setSelect(id => id === 'screen:old'
    ? pending.promise : Promise.resolve({ id, name: 'Replacement screen' }));
  const work = h.screenshot.select({ id: 'screen:old' });
  h.screenshot.reset();
  h.session.record = { mode: 'vision' };
  assert.equal(await h.screenshot.select({ id: 'screen:replacement' }), true);
  const paintsAfterReplacement = h.paints.length;
  pending.resolve({ id: 'screen:old', name: 'Old screen' });
  assert.equal(await work, false);
  assert.equal(h.screenshot.source.id, 'screen:replacement');
  assert.equal(h.screenshot.state().captureReady, true);
  assert.equal(h.screenshot.state().autoScreenshot, true);
  assert.equal(h.paints.length, paintsAfterReplacement);
});

test('the most recent source choice wins when select responses finish out of order', async () => {
  const h = harness();
  const older = deferred();
  const newer = deferred();
  h.setSelect(id => id === 'screen:older' ? older.promise : newer.promise);
  const first = h.screenshot.select({ id: 'screen:older' });
  const second = h.screenshot.select({ id: 'screen:newer' });
  newer.resolve({ id: 'screen:newer', name: 'Newer choice' });
  assert.equal(await second, true);
  older.resolve({ id: 'screen:older', name: 'Older choice' });
  assert.equal(await first, false);
  assert.equal(h.screenshot.source.id, 'screen:newer');
});

test('automatic capture deduplicates frames, pauses acquisition, and resumes on changed content', async () => {
  const h = harness({ auto: true });
  await h.screenshot.tick();
  h.requests[0].turn.status = 'done';
  h.screenshot.sync();
  await h.screenshot.tick();
  assert.equal(h.requests.length, 1, 'unchanged content must not create a second question');
  h.session.paused = true;
  h.screenshot.sync();
  const callsBeforePause = h.calls;
  await h.screenshot.tick();
  assert.equal(h.calls, callsBeforePause);
  assert.equal(h.screenshot.state().autoScreenshot, false);
  h.session.paused = false;
  h.setTake(async () => frame('changed-screen', 200));
  await h.screenshot.tick();
  assert.equal(h.requests.length, 2);
  assert.deepEqual(h.requests[1].images, ['changed-screen']);
});

test('pausing an in-flight capture discards its result and prevents overlapping acquisition', async () => {
  const h = harness({ auto: true });
  const pending = deferred();
  h.setTake(() => pending.promise);
  const work = h.screenshot.tick();
  await assert.rejects(h.screenshot.capture(true), /上一张截图/);
  await h.screenshot.tick();
  assert.equal(h.calls, 1);
  h.session.paused = true;
  pending.resolve(frame('discarded-screen'));
  await work;
  assert.equal(h.requests.length, 0);
  assert.deepEqual(h.images(), []);
  assert.equal(h.screenshot.state().autoScreenshot, false);
});
