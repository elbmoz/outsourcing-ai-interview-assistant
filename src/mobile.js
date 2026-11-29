const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomBytes, randomInt, timingSafeEqual, createHash } = require('node:crypto');

const PIN_LIFETIME = 10 * 60 * 1000;
const PAIR_LIFETIME = 6 * 60 * 60 * 1000;
const REMEMBERED_PAIR_LIFETIME = 30 * 24 * 60 * 60 * 1000;
const MAX_PAIRINGS = 8;
const COOKIE_NAME = 'waibao_ai_companion';
const KEEPALIVE = ': keepalive\n\n';
const STATIC = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/icon.png', ['../ui/icon.png', 'image/png']],
]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function ipv4Number(address) {
  const parts = address?.split('.').map(Number);
  if (parts?.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return null;
  }
  return parts.reduce((value, part) => (value << 8) | part, 0);
}

function lanInterfaces() {
  return Object.values(os.networkInterfaces()).flat().filter((item) => {
    if (!item || item.internal || item.family !== 'IPv4') return false;
    const [first, second] = item.address.split('.').map(Number);
    return first === 10 || (first === 172 && second >= 16 && second <= 31)
      || (first === 192 && second === 168) || (first === 169 && second === 254);
  });
}

function isSameNetwork(socket, interfaces) {
  if (socket.remoteAddress === '127.0.0.1' && socket.localAddress === '127.0.0.1') return true;
  const remote = ipv4Number(socket.remoteAddress);
  if (remote === null) return false;
  return interfaces.some(({ address, netmask }) => {
    const mask = ipv4Number(netmask);
    return mask !== null && address === socket.localAddress
      && (remote & mask) === (ipv4Number(address) & mask);
  });
}

function trimText(value, limit) {
  return typeof value === 'string' ? value.slice(0, limit) : '';
}

function projectState(state) {
  state = state ?? {};
  const rawTurns = Array.isArray(state.turns) ? state.turns : [];
  const turns = [];
  let publishedCharacters = 0;
  for (let index = rawTurns.length - 1; index >= 0 && turns.length < 120; index -= 1) {
    const raw = rawTurns[index];
    if (!raw || (typeof raw.id !== 'string' && typeof raw.id !== 'number')) continue;
    const turn = {
      id: String(raw.id).slice(0, 100),
      question: trimText(raw.question, 4000),
      brief: trimText(raw.brief, 12_000),
      detail: trimText(raw.detail, 24_000),
      prediction: trimText(raw.prediction, 6000),
      predictionStatus: trimText(raw.predictionStatus, 32),
      kind: trimText(raw.kind, 32),
      status: trimText(raw.status, 32),
    };
    publishedCharacters += turn.question.length + turn.brief.length + turn.detail.length + turn.prediction.length;
    if (publishedCharacters > 300_000) break;
    turns.unshift(turn);
  }
  return {
    active: Boolean(state.active),
    paused: Boolean(state.paused),
    mode: trimText(state.mode, 32),
    title: trimText(state.title, 100),
    captureReady: Boolean(state.active && state.captureReady),
    screenshotCacheCount: Math.min(8, Math.max(0, Math.floor(Number(state.screenshotCacheCount) || 0))),
    autoScreenshot: Boolean(state.active && state.autoScreenshot),
    audioActive: Boolean(state.active && state.audioActive),
    selectedQuestionId: trimText(state.selectedQuestionId, 100),
    turns: state.active ? turns : [],
  };
}

function setHeaders(response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy', [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'self'", "img-src 'self'",
    "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'",
  ].join('; '));
}

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    const maxBytes = 16_384;
    const badBody = () => new RequestError(400, '请检查提交的内容后重试。');
    const largeBody = () => new RequestError(413, '提交的内容太长。');
    request.once('error', () => reject(badBody()));
    const contentType = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/json' || Number(request.headers['content-length']) > maxBytes) {
      request.resume();
      reject(contentType !== 'application/json' ? badBody() : largeBody());
      return;
    }
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        chunks.length = 0;
        reject(largeBody());
        return;
      }
      chunks.push(chunk);
    });
    request.once('end', () => {
      if (total > maxBytes) return;
      try {
        const value = JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
        if (value === null || typeof value !== 'object' || Array.isArray(value)) throw badBody();
        resolve(value);
      } catch {
        reject(badBody());
      }
    });
  });
}

function createMobileService({ onAction = () => {}, onStatus = () => {}, directory } = {}) {
  if (directory !== undefined && (typeof directory !== 'string' || !path.isAbsolute(directory))) {
    throw new Error('手机配对目录必须是绝对路径。');
  }
  const persistenceFile = directory ? path.join(directory, 'mobile-pairing.json') : null;
  const pairingLifetime = persistenceFile ? REMEMBERED_PAIR_LIFETIME : PAIR_LIFETIME;
  const sessions = new Map();
  const clients = new Set();
  const pinFailures = new Map();
  let server = null;
  let lifecycle = Promise.resolve();
  let interfaces = [];
  let acceptedHosts = new Set();
  let urls = [];
  let pin = '';
  let expiresAt = null;
  let failures = 0;
  let state = projectState();
  let stateEvent = encodeState();
  let publishTimer = null;
  let pinTimer = null;
  let heartbeatTimer = null;
  let persistenceLoaded = false;
  let persistenceQueue = Promise.resolve();
  let preferredPort = 0;
  let persistenceError = '';

  const tokenHash = token => createHash('sha256').update(token).digest('hex');

  async function loadPairings() {
    if (persistenceLoaded) return;
    persistenceLoaded = true;
    if (!persistenceFile) return;
    let record;
    try {
      record = JSON.parse(await fs.readFile(persistenceFile, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') persistenceError = '上次手机配对记录无法读取，请重新配对。';
      return;
    }
    if (record?.version !== 1 || !Array.isArray(record.sessions)) {
      persistenceError = '上次手机配对记录格式不受支持，请重新配对。';
      return;
    }
    if (Number.isInteger(record.port) && record.port >= 1024 && record.port <= 65535) preferredPort = record.port;
    const now = Date.now();
    for (const item of record.sessions.slice(0, MAX_PAIRINGS)) {
      if (/^[a-f0-9]{64}$/.test(item?.tokenHash) && Number.isSafeInteger(item.expiresAt) &&
        item.expiresAt > now && item.expiresAt <= now + REMEMBERED_PAIR_LIFETIME) {
        sessions.set(item.tokenHash, { expiresAt: item.expiresAt, recentActions: [] });
      }
    }
  }

  function persistPairings() {
    if (!persistenceFile) return Promise.resolve();
    const operation = persistenceQueue.then(async () => {
      const record = {
        version: 1,
        port: preferredPort,
        sessions: [...sessions].map(([hash, value]) => ({ tokenHash: hash, expiresAt: value.expiresAt })),
      };
      const temporary = persistenceFile + '.' + randomBytes(6).toString('hex') + '.tmp';
      try {
        await fs.mkdir(directory, { recursive: true });
        await fs.writeFile(temporary, JSON.stringify(record) + '\n', { mode: 0o600, flag: 'wx' });
        await fs.rename(temporary, persistenceFile);
        persistenceError = '';
      } catch (error) {
        await fs.rm(temporary, { force: true }).catch(() => {});
        persistenceError = '手机配对记录未能保存，请检查本地数据目录。';
        throw error;
      }
    });
    persistenceQueue = operation.catch(() => {});
    return operation;
  }

  function status() {
    const connectedTokens = new Set([...clients].map((client) => client.token));
    return {
      active: Boolean(server?.listening),
      urls: [...urls],
      pin: expiresAt > Date.now() ? pin : '',
      connected: connectedTokens.size > 0,
      connections: connectedTokens.size,
      expiresAt,
      rememberPairings: Boolean(persistenceFile),
      persistenceError,
    };
  }

  function notifyStatus() {
    try {
      onStatus(status());
    } catch {
      // A closing desktop window may no longer have a status listener.
    }
  }

  function encodeState() {
    return `data: ${JSON.stringify(state)}\n\n`;
  }

  function send(client, event) {
    if (client.response.destroyed || client.response.writableEnded) return;
    if (client.backpressured) {
      if (event !== KEEPALIVE) client.needsState = true;
      return;
    }
    if (client.response.write(event)) return;
    client.backpressured = true;
    client.response.once('drain', () => {
      client.backpressured = false;
      if (!client.needsState) return;
      client.needsState = false;
      send(client, stateEvent);
    });
  }

  function update(next) {
    state = projectState(next);
    if (!clients.size || publishTimer) return;
    publishTimer = setTimeout(() => {
      publishTimer = null;
      stateEvent = encodeState();
      for (const client of clients) send(client, stateEvent);
    }, 80);
    publishTimer.unref();
  }

  function cookieToken(request) {
    const cookies = request.headers.cookie?.split(';').map(item => item.trim()) || [];
    // Accept the earlier cookie when migrating a remembered phone pairing.
    for (const name of [COOKIE_NAME, 'mianshi_companion']) {
      const token = cookies.find(item => item.startsWith(name + '='))?.slice(name.length + 1);
      if (typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)) return token;
    }
    return null;
  }

  function tokenFrom(request) {
    const token = cookieToken(request);
    if (!token) return null;
    const hash = tokenHash(token);
    return (sessions.get(hash)?.expiresAt ?? 0) > Date.now() ? hash : null;
  }

  function checkOrigin(request) {
    const expected = `http://${request.headers.host}`;
    if (request.headers.origin !== expected || !['same-origin', undefined].includes(request.headers['sec-fetch-site'])) {
      throw new RequestError(403, '请从配对页面提交操作。');
    }
  }

  function pruneSessions() {
    const now = Date.now();
    let changed = false;
    for (const [token, value] of sessions) {
      if (value.expiresAt > now) continue;
      sessions.delete(token);
      changed = true;
      for (const client of clients) {
        if (client.token === token) client.response.end();
      }
    }
    return changed;
  }

  async function pair(request, response) {
    checkOrigin(request);
    const { pin: submitted } = await readJson(request);
    await queue(async () => {
      if (!server?.listening || Date.now() >= expiresAt) {
        throw new RequestError(410, '配对码已过期，请在电脑上重新开启手机伴侣。');
      }
      const remote = request.socket.remoteAddress;
      const prior = pinFailures.get(remote) ?? 0;
      if (prior >= 6 || failures >= 30) throw new RequestError(429, '尝试次数过多，请在电脑上重新开启手机伴侣。');
      if (typeof submitted !== 'string' || !/^\d{6}$/.test(submitted)
        || !timingSafeEqual(Buffer.from(pin), Buffer.from(submitted))) {
        pinFailures.set(remote, prior + 1);
        failures += 1;
        throw new RequestError(403, '配对码有误，请检查电脑上显示的 6 位数字。');
      }
      pruneSessions();
      const existing = tokenFrom(request);
      if (!existing && sessions.size >= MAX_PAIRINGS) {
        throw new RequestError(429, '已达到连接上限，请在电脑上重新开启手机伴侣。');
      }
      const token = existing ? cookieToken(request) : randomBytes(32).toString('hex');
      const hash = tokenHash(token);
      const previous = sessions.get(hash);
      sessions.set(hash, { expiresAt: Date.now() + pairingLifetime, recentActions: [] });
      try {
        await persistPairings();
      } catch {
        if (previous) sessions.set(hash, previous);
        else sessions.delete(hash);
        throw new RequestError(500, '手机配对记录未能保存，请重试。');
      }
      pinFailures.delete(remote);
      response.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${pairingLifetime / 1000}`);
      json(response, 200, { state });
    });
  }

  function connect(request, response, token) {
    if (clients.size >= MAX_PAIRINGS * 2 || [...clients].filter((client) => client.token === token).length >= 2) {
      throw new RequestError(429, '打开的练习页面过多，请关闭其他页面后重试。');
    }
    request.socket.setNoDelay(true);
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Connection': 'keep-alive' });
    const client = { response, token, backpressured: false, needsState: false };
    clients.add(client);
    response.once('close', () => {
      if (clients.delete(client)) notifyStatus();
    });
    stateEvent = encodeState();
    send(client, stateEvent);
    notifyStatus();
  }

  async function action(request, response, token) {
    checkOrigin(request);
    if (!state.active) throw new RequestError(409, '请先在电脑上开始练习。');
    const { type, text } = await readJson(request);
    if (!['pause', 'clear', 'finish', 'question', 'screenshot', 'screenshot-cache'].includes(type)) throw new RequestError(400, '这个操作暂时不可用。');
    if (['question', 'screenshot', 'screenshot-cache'].includes(type) && state.paused) {
      throw new RequestError(409, '请继续演练后提交题目或截图。');
    }
    if (['screenshot', 'screenshot-cache'].includes(type) && !state.captureReady) {
      throw new RequestError(409, '请先在电脑选择截图来源。');
    }
    if (type === 'question' && (typeof text !== 'string' || !text.trim() || text.length > 4000)) {
      throw new RequestError(400, '请输入 1 到 4000 字的题目。');
    }
    const record = sessions.get(token);
    if (!record || record.expiresAt <= Date.now()) throw new RequestError(401, '配对已结束。');
    const now = Date.now();
    record.recentActions = record.recentActions.filter((time) => now - time < 10_000);
    if (record.recentActions.length >= 8) throw new RequestError(429, '操作太快，请稍后重试。');
    record.recentActions.push(now);
    const result = await onAction(type === 'question' ? { type, text: text.trim() } : { type });
    if (result === false) throw new RequestError(409, '电脑当前无法执行此操作。');
    response.writeHead(204).end();
  }

  async function handle(request, response) {
    setHeaders(response);
    try {
      if (!acceptedHosts.has(request.headers.host) || !isSameNetwork(request.socket, interfaces)) {
        throw new RequestError(403, '请使用电脑显示的同一局域网地址。');
      }
      if (request.method === 'GET' && STATIC.has(request.url)) {
        const [filename, mime] = STATIC.get(request.url);
        const file = await fs.readFile(path.join(__dirname, '..', 'mobile', filename));
        response.writeHead(200, { 'Content-Type': mime, 'Content-Length': file.length }).end(file);
        return;
      }
      if (request.method === 'POST' && request.url === '/api/pair') {
        await pair(request, response);
        return;
      }
      if (!['/api/session', '/api/events', '/api/action'].includes(request.url)) {
        throw new RequestError(404, '此页面不存在。');
      }
      const token = tokenFrom(request);
      if (!token) throw new RequestError(401, '请先用电脑上的配对码连接。');
      if (request.method === 'GET' && request.url === '/api/session') json(response, 200, { state });
      else if (request.method === 'GET' && request.url === '/api/events') connect(request, response, token);
      else if (request.method === 'POST' && request.url === '/api/action') await action(request, response, token);
      else throw new RequestError(405, '此请求方式不可用。');
    } catch (error) {
      if (response.destroyed || response.writableEnded) return;
      if (response.headersSent) response.end();
      else if (error instanceof RequestError) json(response, error.status, { error: error.message });
      else json(response, 500, { error: '电脑暂时无法处理此请求。' });
    }
  }

  function queue(operation) {
    const request = lifecycle.then(operation);
    lifecycle = request.catch(() => {});
    return request;
  }

  function start() {
    return queue(async () => {
      if (server) return status();
      await loadPairings();
      interfaces = lanInterfaces();
      const instance = http.createServer({ maxHeaderSize: 8192, headersTimeout: 10_000, requestTimeout: 15_000 }, handle);
      instance.maxConnections = 64;
      const listen = port => new Promise((resolve, reject) => {
        const onError = (error) => reject(error);
        instance.once('error', onError);
        instance.listen(port, '0.0.0.0', () => {
          instance.removeListener('error', onError);
          resolve();
        });
      });
      try {
        await listen(preferredPort);
      } catch (error) {
        if (!preferredPort || error.code !== 'EADDRINUSE') throw error;
        await listen(0);
      }
      server = instance;
      const { port } = server.address();
      preferredPort = port;
      try {
        pruneSessions();
        await persistPairings();
      } catch {
        await new Promise(resolve => instance.close(resolve));
        server = null;
        throw new Error('手机协作未能保存连接地址，请检查本地数据目录。');
      }
      const addresses = [...new Set(interfaces.map((item) => item.address))];
      acceptedHosts = new Set(['127.0.0.1', 'localhost', ...addresses].map((address) => `${address}:${port}`));
      urls = (addresses.length ? addresses : ['127.0.0.1']).map((address) => `http://${address}:${port}`);
      pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
      expiresAt = Date.now() + PIN_LIFETIME;
      pinTimer = setTimeout(notifyStatus, PIN_LIFETIME);
      pinTimer.unref();
      heartbeatTimer = setInterval(() => {
        if (pruneSessions()) void persistPairings().catch(notifyStatus);
        for (const client of clients) send(client, KEEPALIVE);
      }, 15_000);
      heartbeatTimer.unref();
      notifyStatus();
      return status();
    });
  }

  function stop() {
    return queue(async () => {
      if (!server) return status();
      const instance = server;
      server = null;
      clearTimeout(publishTimer);
      clearTimeout(pinTimer);
      clearInterval(heartbeatTimer);
      publishTimer = null;
      for (const client of clients) client.response.end('event: stopped\ndata: {}\n\n');
      clients.clear();
      pinFailures.clear();
      if (!persistenceFile) sessions.clear();
      failures = 0;
      urls = [];
      acceptedHosts.clear();
      pin = '';
      expiresAt = null;
      await new Promise((resolve) => {
        const forceClose = setTimeout(() => instance.closeAllConnections(), 200);
        forceClose.unref();
        instance.close(() => {
          clearTimeout(forceClose);
          resolve();
        });
      });
      notifyStatus();
      return status();
    });
  }

  function resetPairings() {
    return queue(async () => {
      await persistenceQueue;
      for (const client of clients) client.response.end('event: stopped\ndata: {}\n\n');
      clients.clear();
      sessions.clear();
      preferredPort = server?.address().port ?? 0;
      persistenceLoaded = true;
      persistenceError = '';
      if (persistenceFile) await fs.rm(persistenceFile, { force: true });
      notifyStatus();
    });
  }

  return { start, status, stop, update, resetPairings };
}

module.exports = { createMobileService };
