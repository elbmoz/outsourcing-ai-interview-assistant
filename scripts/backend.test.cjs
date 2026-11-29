'use strict';

const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createModelService } = require('../src/model.js');
const { createStorage } = require('../src/storage.js');

const fixtureEncryption = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(value).map((byte) => byte ^ 0xa5),
  decryptString: (bytes) => bytes.map((byte) => byte ^ 0xa5).toString('utf8'),
};

test('model connection validates missing address and model before any request', async () => {
  const settings = { model: { baseUrl: '', name: 'deepseek-flash' } };
  const service = createModelService({ getSettings: () => settings, getSecrets: () => ({}), emit() {} });
  await assert.rejects(service.test(), /API 基础地址.*示例地址不会自动保存/);
  settings.model.baseUrl = 'api.deepseek.com';
  await assert.rejects(service.test(), /API 基础地址.*格式无效/);
  settings.model.baseUrl = 'https://api.deepseek.com';
  settings.model.name = '';
  await assert.rejects(service.test(), /API 配置.*模型.*分别填写/);
  service.close();
});

test('persists settings, encrypted credentials and amended history', async (t) => {
  const tempParent = path.resolve(os.tmpdir());
  const root = await fs.mkdtemp(path.join(tempParent, 'practice-storage-test-'));
  t.after(async () => {
    if (path.dirname(root) === tempParent && path.basename(root).startsWith('practice-storage-test-')) {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
  const directory = path.join(root, 'data');
  const knowledgePath = path.join(root, 'knowledge');
  await fs.mkdir(knowledgePath);
  await fs.writeFile(path.join(knowledgePath, '坐标转换.MD'),
    '\uFEFF---\r\nname: "坐标转换"\r\ndescription: 坐标改变与点云配准\r\n---\r\n\r\n刚体变化记录。');
  await fs.writeFile(path.join(knowledgePath, '紧急演练.md'), '消防设备记录。');
  const storage = createStorage({ directory, safeStorage: fixtureEncryption });
  assert.equal((await storage.loadSettings()).settings.appearance.theme, 'dark');

  const saved = await storage.saveSettings({
    settings: {
      appearance: { theme: 'light' },
      context: { knowledgePath, briefPrompt: '语言自然。' },
      model: { baseUrl: 'http://localhost:9012/v1', name: 'fixture' },
    },
    secrets: { modelKey: 'fixture-private-value' },
  });
  assert.equal(saved.secretStatus.modelKey, true);
  assert.equal(JSON.stringify(saved).includes('fixture-private-value'), false);
  const disk = await fs.readFile(path.join(directory, 'settings.json'), 'utf8');
  assert.equal(disk.includes('fixture-private-value'), false);
  const bytes = Buffer.from(JSON.parse(disk).credentials.modelKey, 'base64');
  assert.notEqual(bytes.toString('utf8'), 'fixture-private-value');

  const reopened = createStorage({ directory, safeStorage: fixtureEncryption });
  await reopened.loadSettings();
  assert.equal(reopened.getSecrets().modelKey, 'fixture-private-value');
  await Promise.all([
    reopened.saveSettings({ settings: { appearance: { fontSize: 18 } } }),
    reopened.saveSettings({ settings: { model: { contextTurns: 3 } }, secrets: { modelKey: '' } }),
  ]);
  const concurrent = (await reopened.loadSettings()).settings;
  assert.equal(concurrent.appearance.fontSize, 18);
  assert.equal(concurrent.model.contextTurns, 3);
  assert.equal(reopened.getSecrets().modelKey, 'fixture-private-value');

  const item = (await reopened.listKnowledge()).find(({ name }) => name === '坐标转换');
  assert.equal(item?.description, '坐标改变与点云配准');
  assert.equal((await reopened.readKnowledge(item.id)).content, '刚体变化记录。');
  assert.deepEqual((await reopened.findKnowledge('怎么做点云配准？')).map(({ id }) => id), [item.id]);
  await assert.rejects(reopened.readKnowledge('../out.md'), /编号无效/);

  const session = {
    id: 'practice-1',
    title: '练习记录',
    mode: 'interview',
    startedAt: '2026-01-02T03:04:05Z',
    endedAt: null,
    turns: [{ id: 'turn-1', kind: 'text', question: '练习题', status: 'ready', extra: true }],
    transcript: [],
  };
  await reopened.saveHistory(session);
  await reopened.saveHistory({ ...session, endedAt: '2026-01-02T03:08:05Z', title: '课后练习' });
  const records = await reopened.listHistory();
  assert.equal(records.length, 1);
  assert.equal(records[0].title, '课后练习');
  assert.equal(records[0].turns[0].extra, true);
  const exportPath = path.join(root, 'export.json');
  assert.deepEqual(await reopened.exportHistory([session.id], exportPath), { count: 1 });
  assert.deepEqual(JSON.parse(await fs.readFile(exportPath, 'utf8')), records);
  await assert.rejects(reopened.exportHistory([session.id], path.join(directory, 'settings.json')),
    /避免覆盖/);

  const reset = await reopened.resetSettings();
  assert.equal(reset.settings.appearance.theme, 'dark');
  assert.equal(reset.settings.context.briefPrompt, '语言自然。');
  assert.equal(reset.settings.context.knowledgePath, knowledgePath);
  assert.equal(reset.secretStatus.modelKey, true);
  assert.equal((await reopened.saveSettings({ secrets: { modelKey: null } })).secretStatus.modelKey, false);
  assert.deepEqual(await reopened.deleteHistory([session.id]), { count: 1 });
  await reopened.saveHistory(session);
  await reopened.clearData();
  assert.deepEqual(await reopened.listHistory(), []);
  assert.deepEqual(await reopened.listKnowledge(), []);
  assert.equal(await fs.readFile(path.join(knowledgePath, '紧急演练.md'), 'utf8'), '消防设备记录。');
});

test('parses split SSE, scopes reference data and cancels an in-flight stream', async (t) => {
  const requests = [];
  const closed = new EventEmitter();
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    const request = JSON.parse(raw);
    requests.push({ url: req.url, auth: req.headers.authorization, request });
    const lastContent = request.messages.at(-1).content;
    if (!request.stream || Array.isArray(lastContent)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: Array.isArray(lastContent) ? '视觉回答' : 'OK' } }] }));
      return;
    }
    if (lastContent === '错误例') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'fixture-private-value' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    if (lastContent === '取消例') {
      res.once('close', () => closed.emit('close'));
      res.write('data: {"choices":[{"delta":{"content":"已经开始"}}]}\n\n');
      return;
    }
    const event = Buffer.from('data: {"choices":[{"delta":\r\ndata: {"content":"示例回答"}}]}\r\n\r\n');
    const split = event.indexOf(Buffer.from('示')) + 1;
    res.write(event.subarray(0, split));
    await delay(10);
    res.write(event.subarray(split));
    res.end('data: [DONE]\r\n\r\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const events = new EventEmitter();
  const packets = [];
  const service = createModelService({
    getSettings: () => ({
      model: { baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1', name: 'fixture', contextTurns: 1, maxTokens: 512 },
      context: { profile: '用户背景', detailPrompt: '注意原理。' },
    }),
    getSecrets: () => ({ modelKey: 'fixture-private-value' }),
    findKnowledge: async () => [{ name: '本地资料', content: '仅供详细回答的练习资料。' }],
    emit: (packet) => { packets.push(packet); events.emit(packet.id, packet); },
  });
  t.after(() => service.close());

  async function run(request) {
    const signal = AbortSignal.timeout(3000);
    // Register before start because a validation failure can return immediately.
    let resolve;
    const completion = new Promise((finish) => { resolve = finish; });
    const listener = (packet) => { if (packet.done || packet.error) resolve(packet); };
    events.on(request.id, listener);
    try {
      service.start(request);
      return await Promise.race([completion,
        new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))]);
    } finally {
      events.off(request.id, listener);
    }
  }

  const context = [
    { role: 'user', content: '应该裁剪的内容' },
    { role: 'user', content: '上一问' },
    { role: 'assistant', content: '上一答' },
  ];
  assert.deepEqual(await run({ id: 'brief', kind: 'brief', question: '简短例', context }), { id: 'brief', done: true });
  assert.equal(packets.find(({ id, delta }) => id === 'brief' && delta).delta, '示例回答');
  const brief = requests.at(-1);
  assert.equal(brief.url, '/v1/chat/completions');
  assert.equal(brief.auth, 'Bearer fixture-private-value');
  assert.equal(brief.request.messages.length, 4);
  assert.equal(JSON.stringify(brief.request).includes('仅供详细回答'), false);
  assert.equal(JSON.stringify(brief.request).includes('应该裁剪'), false);

  assert.deepEqual(await run({ id: 'detail', kind: 'detail', question: '详细例' }), { id: 'detail', done: true });
  assert.match(requests.at(-1).request.messages[0].content, /本地资料[\s\S]+仅供详细回答/);
  assert.deepEqual(await run({
    id: 'vision',
    kind: 'vision',
    images: ['data:image/png;base64,AA=='],
  }), { id: 'vision', done: true });
  assert.equal(requests.at(-1).request.messages.at(-1).content[1].type, 'image_url');

  const error = await run({ id: 'error', kind: 'brief', question: '错误例' });
  assert.match(error.error, /鉴权失败/);
  assert.equal(error.error.includes('fixture-private-value'), false);
  assert.deepEqual(await service.test(), { ok: true });

  const first = once(events, 'cancel', { signal: AbortSignal.timeout(3000) });
  service.start({ id: 'cancel', kind: 'brief', question: '取消例' });
  assert.deepEqual((await first)[0], { id: 'cancel', delta: '已经开始' });
  const connectionClosed = once(closed, 'close', { signal: AbortSignal.timeout(3000) });
  assert.equal(service.cancel('cancel'), true);
  await connectionClosed;
  assert.equal(packets.filter(({ id }) => id === 'cancel').length, 1);
});

test('migrates a saved shared pause into split inputs and preserves fractional preferences', async (t) => {
  const parent = path.resolve(os.tmpdir());
  const directory = await fs.mkdtemp(path.join(parent, 'practice-migration-test-'));
  t.after(async () => {
    if (path.dirname(directory) === parent && path.basename(directory).startsWith('practice-migration-test-')) {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({
    version: 1,
    settings: { voice: { pauseMs: 1750 }, shortcuts: { toggleWindow: 'Control+Alt+H' } },
    credentials: {},
  }));
  const store = createStorage({ directory, safeStorage: fixtureEncryption });
  const loaded = (await store.loadSettings()).settings;
  assert.equal(loaded.voice.playbackPauseMs, 1750);
  assert.equal(loaded.voice.microphonePauseMs, 1750);
  assert.equal(loaded.shortcuts.toggleWindow, 'Control+Alt+H');
  assert.equal(loaded.shortcuts.screenshotSend, 'Control+Enter');

  await store.saveSettings({ settings: {
    voice: { playbackPauseMs: 650, micGateDb: -32.5 },
    appearance: { controlsOpacity: 0.73, textOpacity: 0.89 },
    practice: { autoScreenshot: true, screenshotChangeThreshold: 0.018 },
    model: { thinkingParameter: 'enable_thinking', detailThinking: true },
  } });
  const reopened = createStorage({ directory, safeStorage: fixtureEncryption });
  const saved = (await reopened.loadSettings()).settings;
  assert.equal(saved.voice.playbackPauseMs, 650);
  assert.equal(saved.voice.microphonePauseMs, 1750);
  assert.equal(saved.voice.micGateDb, -32.5);
  assert.equal(saved.appearance.controlsOpacity, 0.73);
  assert.equal(saved.appearance.textOpacity, 0.89);
  assert.equal(saved.practice.screenshotChangeThreshold, 0.018);
  assert.equal(saved.model.thinkingParameter, 'enable_thinking');
  assert.equal(saved.model.detailThinking, true);

  const legacy = (await reopened.saveSettings({ settings: { voice: { pauseMs: 900 } } })).settings;
  assert.equal(legacy.voice.playbackPauseMs, 900);
  assert.equal(legacy.voice.microphonePauseMs, 900);
  const bounds = (await reopened.saveSettings({ settings: {
    appearance: { controlsOpacity: 0, textOpacity: 2 },
    practice: { screenshotChangeThreshold: 0, screenshotIntervalSec: 0 },
  } })).settings;
  assert.equal(bounds.appearance.controlsOpacity, 0.25);
  assert.equal(bounds.appearance.textOpacity, 1);
  assert.equal(bounds.practice.screenshotChangeThreshold, 0.001);
  assert.equal(bounds.practice.screenshotIntervalSec, 2);
  const reset = (await reopened.resetSettings()).settings;
  assert.equal(reset.model.thinkingParameter, 'enable_thinking');
  assert.equal(reset.model.detailThinking, false);
});

test('sends selected per-kind thinking parameters and reports provider rejection without retry', async (t) => {
  const requests = [];
  let reject = false;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(chunks)));
    res.writeHead(reject ? 400 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(reject ? { error: { message: 'unsupported parameter' } }
      : { choices: [{ message: { content: '本地模拟回答' } }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const settings = {
    model: {
      baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
      name: 'fixture', maxTokens: 512, contextTurns: 2,
      briefThinking: true, detailThinking: false, visionThinking: true, predictionThinking: false,
      thinkingParameter: 'omit',
    },
    context: {},
  };
  const completed = new EventEmitter();
  const service = createModelService({
    getSettings: () => structuredClone(settings), getSecrets: () => ({}),
    emit: (packet) => { if (packet.done || packet.error) completed.emit(packet.id, packet); },
  });
  t.after(() => service.close());
  let serial = 0;
  async function request(kind) {
    const id = 'thinking-' + ++serial;
    const done = once(completed, id, { signal: AbortSignal.timeout(3000) });
    service.start({ id, kind, question: '测试', images: ['data:image/png;base64,AA=='] });
    return (await done)[0];
  }

  await request('brief');
  assert.equal('thinking' in requests.at(-1), false);
  assert.equal('enable_thinking' in requests.at(-1), false);
  assert.equal('reasoning_effort' in requests.at(-1), false);
  for (const mode of ['thinking', 'enable_thinking', 'reasoning_effort']) {
    settings.model.thinkingParameter = mode;
    for (const kind of ['brief', 'detail', 'vision', 'prediction']) {
      assert.equal((await request(kind)).done, true);
      const enabled = settings.model[kind+'Thinking'];
      const expected = {
        thinking: { type: enabled ? 'enabled' : 'disabled' },
        enable_thinking: enabled,
        reasoning_effort: enabled ? 'high' : 'none',
      }[mode];
      assert.deepEqual(requests.at(-1)[mode], expected);
      for (const other of ['thinking', 'enable_thinking', 'reasoning_effort'].filter(key => key !== mode)) {
        assert.equal(other in requests.at(-1), false);
      }
    }
  }
  reject = true;
  const before = requests.length;
  assert.match((await request('brief')).error, /模型拒绝了请求/);
  assert.equal(requests.length, before + 1);
});
