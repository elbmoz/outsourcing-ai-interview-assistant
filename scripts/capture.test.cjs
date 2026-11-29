const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createCaptureService, frameChanged } = require('../src/capture');

function image(value = 30) {
  const pixels = Buffer.alloc(96 * 60 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = value;
    pixels[i + 1] = value;
    pixels[i + 2] = value;
    pixels[i + 3] = 255;
  }
  return {
    isEmpty: () => false,
    getSize: () => ({ width: 1200, height: 750 }),
    resize: () => ({ toBitmap: () => pixels }),
    toDataURL: () => 'data:image/png;base64,bGlzdA==',
    toJPEG: quality => Buffer.from('jpeg-quality-' + quality),
  };
}

test('keeps an explicitly selected source authorized while lists expire, without fallback', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  let available = [
    { id: 'window:own:0', name: 'Own app', thumbnail: image() },
    { id: 'window:other:0', name: 'Practice source', thumbnail: image(70) },
    { id: 'screen:primary:0', name: 'Screen', thumbnail: image() },
  ];
  const service = createCaptureService({
    desktopCapturer: { getSources: async () => available },
    excludeSource: () => 'window:own:0',
  });
  assert.deepEqual((await service.sources()).map(source => source.id), ['window:other:0', 'screen:primary:0']);
  assert.throws(() => service.select('window:own:0'), /失效/);
  assert.throws(() => service.select('window:unknown:0'), /失效/);
  service.select('window:other:0');
  now += 121_000;
  assert.throws(() => service.select('screen:primary:0'), /失效/);
  await assert.rejects(service.image('window:other:0', 80), /失效/);
  const captured = await service.take(200);
  assert.match(captured.data, /^data:image\/jpeg;base64,/);
  assert.equal(Buffer.from(captured.data.split(',')[1], 'base64').toString(), 'jpeg-quality-95');
  assert.equal(captured.fingerprint.width, 1200);
  assert.equal(captured.fingerprint.pixels.length, 96 * 60);
  assert.ok(captured.fingerprint.pixels.every(value => value === 70));
  available = available.filter(source => source.id !== 'window:other:0');
  await assert.rejects(service.take(80), /已关闭/);
  assert.equal(service.status().id, 'window:other:0');
  service.clear();
  assert.equal(service.status(), null);
  await assert.rejects(service.take(80), /先在电脑/);
});

test('cancels a capture that finishes after its source is cleared or replaced', async () => {
  let finish;
  let pending = false;
  const source = { id: 'screen:primary:0', name: 'Screen', thumbnail: image() };
  const service = createCaptureService({
    desktopCapturer: {
      getSources: () => pending ? new Promise(resolve => { finish = resolve; }) : Promise.resolve([source]),
    },
  });
  await service.sources();
  service.select(source.id);
  pending = true;
  const capture = service.take(80);
  service.clear();
  finish([source]);
  await assert.rejects(capture, /截图已取消/);
});

test('detects meaningful frame changes and ignores small luminance noise', () => {
  const before = { width: 1200, height: 750, pixels: Array(1000).fill(100) };
  const after = structuredClone(before);
  assert.equal(frameChanged(before, after), false);
  after.pixels.fill(109);
  assert.equal(frameChanged(before, after), false);
  after.pixels.fill(100);
  after.pixels.fill(160, 0, 20);
  assert.equal(frameChanged(before, after), true);
  assert.equal(frameChanged(before, after, 0.03), false);
  assert.equal(frameChanged(before, { ...before, width: 1201 }), true);
  assert.equal(frameChanged(null, before), true);
});
