const { app, BrowserWindow, desktopCapturer, dialog, ipcMain, protocol, safeStorage, session } = require('electron');
const { readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { createStorage } = require('./storage');
const { createModelService } = require('./model');
const { createVoiceService } = require('./voice');
const { createMobileService } = require('./mobile');
const { createPlayback } = require('./playback');
const { createWindowPrivacy } = require('./window-privacy');
const { createCaptureService } = require('./capture');
const { prepareDataDirectory } = require('./app-identity');
const { productName } = require('../package.json');

const origin = 'waibao://desktop';
const homeUrl = origin + '/index.html';
const root = path.resolve(__dirname, '..');
const dataDirectory = prepareDataDirectory(app.getPath('appData'),
  process.env.WAIBAO_AI_DATA_DIR || process.env.INTERVIEW_STUDIO_DATA_DIR);
const screenshotArgument = process.argv.indexOf('--screenshot');
const screenshot = screenshotArgument >= 0 ? process.argv[screenshotArgument + 1] : null;

app.setName(productName);
if (process.platform === 'win32') app.setAppUserModelId('local.waibao.ai.interview');
app.setPath('userData', dataDirectory);
protocol.registerSchemesAsPrivileged([
  { scheme: 'waibao', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const frontend = new Map([
  ['/index.html', 'ui/index.html'],
  ['/style.css', 'ui/style.css'],
  ['/app.js', 'ui/app.js'],
  ['/view.js', 'ui/view.js'],
  ['/pages.js', 'ui/pages.js'],
  ['/session.js', 'ui/session.js'],
  ['/capture.js', 'ui/capture.js'],
  ['/audio.js', 'ui/audio.js'],
  ['/pcm-worklet.js', 'ui/pcm-worklet.js'],
  ['/icon.png', 'ui/icon.png'],
  ['/marked.js', 'node_modules/marked/lib/marked.esm.js'],
  ['/purify.js', 'node_modules/dompurify/dist/purify.es.mjs'],
]);
const contentTypes = { '.html': 'text/html; charset=UTF-8', '.css': 'text/css; charset=UTF-8', '.js': 'text/javascript; charset=UTF-8', '.png': 'image/png' };
const policy = "default-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; script-src 'self'";
let window;
let store;
let model;
let voice;
let mobile;
let playback;
let privacy;
let liveSessionActive = false;
let sharedState;
let capture;

const withoutHash = url => typeof url === 'string' ? url.split('#', 1)[0] : '';

function trusted(event) {
  return event.sender === window?.webContents && withoutHash(event.senderFrame?.url) === homeUrl;
}

function notify(channel, value) {
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
    window.webContents.send(channel, value);
  }
}

function handle(channel, callback) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event)) throw new Error('请求来自未知页面。');
    return callback(...args);
  });
}

function configureMedia() {
  const current = session.defaultSession;
  current.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    return webContents === window?.webContents &&
      (requestingOrigin === origin || requestingOrigin === origin + '/') &&
      (permission === 'media' && (details.mediaType === 'audio' || details.mediaType === 'unknown') ||
        permission === 'clipboard-sanitized-write');
  });
  current.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const isDesktop = webContents === window?.webContents && withoutHash(details.requestingUrl) === homeUrl;
    callback(isDesktop && (permission === 'clipboard-sanitized-write' ||
      permission === 'media' && details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio'));
  });
}

function createSpeech() {
  return createVoiceService({
    getSettings: () => store.getSettings(),
    getSecrets: () => store.getSecrets(),
    emit: event => notify('voice:event', event),
  });
}

function registerApi() {
  handle('window:minimize', () => privacy.hide());
  handle('window:show', () => privacy.showInteractive());
  handle('window:close', () => requestWindowClose());
  handle('window:status', () => privacy.status());
  handle('window:session', state => {
    if (typeof state?.active !== 'boolean' || typeof state.visible !== 'boolean') {
      throw new Error('会话窗口状态无效。');
    }
    liveSessionActive = state.active;
    return privacy.setSession(state.active && state.visible);
  });
  handle('window:mouse', () => privacy.toggleMouse());
  handle('window:input', () => privacy.toggleInput());
  handle('settings:load', () => store.loadSettings());
  handle('settings:save', async value => {
    const result = await store.saveSettings(value);
    privacy.apply();
    return result;
  });
  handle('settings:reset', async () => {
    const result = await store.resetSettings();
    privacy.apply();
    privacy.showInteractive();
    return result;
  });
  handle('settings:clear', async (exitAfterClear = false) => {
    await mobile.stop();
    await mobile.resetPairings();
    capture.clear();
    model.close();
    await playback.stop();
    await voice.close();
    voice = createSpeech();
    const result = await store.clearData();
    if (!exitAfterClear) {
      privacy.apply();
      privacy.showInteractive();
    }
    return result;
  });
  handle('model:test', () => model.test());
  handle('model:start', request => model.start(request));
  handle('model:cancel', id => model.cancel(id));
  handle('voice:start', request => voice.start(request));
  handle('voice:stop', channel => voice.stop(channel));
  ipcMain.on('voice:pcm', (event, channel, bytes) => {
    if (trusted(event)) voice.push(channel, bytes);
  });
  handle('capture:sources', () => capture.sources());
  handle('capture:select', id => capture.select(id));
  handle('capture:take', quality => capture.take(quality));
  handle('capture:release', () => capture.clear());
  handle('capture:playback-start', channel => playback.start(channel));
  handle('capture:playback-stop', channel => playback.stop(channel));
  handle('capture:image', (id, quality) => capture.image(id, quality));
  handle('knowledge:reveal', async id => {
    const entry = await store.readKnowledge(id);
    const file = path.join(store.getSettings().context.knowledgePath, entry.id);
    const { shell } = require('electron');
    shell.showItemInFolder(file);
  });
  handle('knowledge:choose', async () => {
    const selection = await dialog.showOpenDialog(window, { title: '选择训练资料文件夹', properties: ['openDirectory'] });
    return selection.canceled ? null : selection.filePaths[0];
  });
  handle('knowledge:list', () => store.listKnowledge());
  handle('knowledge:read', id => store.readKnowledge(id));
  handle('history:list', () => store.listHistory());
  handle('history:save', record => store.saveHistory(record));
  handle('history:delete', ids => store.deleteHistory(ids));
  handle('history:export', async ids => {
    const exportPath = await dialog.showSaveDialog(window, {
      title: '导出训练记录', defaultPath: '训练记录.json', filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (exportPath.canceled || !exportPath.filePath) return false;
    await store.exportHistory(ids, exportPath.filePath);
    return true;
  });
  handle('mobile:status', () => mobile.status());
  handle('mobile:start', () => mobile.start());
  handle('mobile:stop', () => mobile.stop());
  handle('mobile:update', state => {
    sharedState = state;
    mobile.update(state);
  });
}

async function createWindow() {
  window = new BrowserWindow({
    title: productName,
    width: 1100,
    height: 800,
    minWidth: 780,
    minHeight: 585,
    show: false,
    backgroundColor: '#00000000',
    frame: false,
    transparent: true,
    icon: path.join(root, 'ui', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: !screenshot,
    },
  });
  privacy = createWindowPrivacy({
    window, iconPath: path.join(root, 'ui', 'icon.png'),
    getSettings: () => store.getSettings(),
    notify: state => notify('window:status-changed', state),
    requestClose: requestWindowClose,
    onAction: action => notify('window:action', action),
  });
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.on('close', event => {
    if (liveSessionActive) {
      event.preventDefault();
      requestWindowClose();
    }
  });
  window.once('ready-to-show', () => { if (!screenshot) window?.show(); });
  await window.loadURL(homeUrl);
  if (screenshot) {
    await new Promise(resolve => setTimeout(resolve, 1400));
    const preview = await window.webContents.capturePage(undefined, { stayHidden: true });
    await writeFile(path.resolve(screenshot), preview.toPNG());
    app.quit();
  }
}

function requestWindowClose() {
  if (liveSessionActive) notify('window:close-requested', null);
  else window.close();
}

async function init() {
  protocol.handle('waibao', async request => {
    const url = new URL(request.url);
    const asset = url.host === 'desktop' && frontend.get(url.pathname);
    if (!asset) return new Response(null, { status: 404 });
    try {
      return new Response(await readFile(path.join(root, asset)), {
        headers: { 'Content-Type': contentTypes[path.extname(url.pathname)], 'Content-Security-Policy': policy },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  store = createStorage({ directory: dataDirectory, safeStorage });
  await store.loadSettings();
  capture = createCaptureService({ desktopCapturer, excludeSource: () => window?.getMediaSourceId() });
  model = createModelService({
    getSettings: () => store.getSettings(),
    getSecrets: () => store.getSecrets(),
    findKnowledge: question => store.findKnowledge(question),
    emit: event => notify('model:event', event),
  });
  voice = createSpeech();
  playback = createPlayback(path.join(root, 'native', 'bin', 'WaibaoAudioCapture.exe'), {
    onPcm: (channel, bytes) => voice.push(channel, bytes),
    onLevel: (channel, level) => notify('voice:event', { channel, type: 'level', level }),
    onError: (channel, message) => {
      notify('voice:event', { channel, type: 'error', message });
      void voice.stop(channel);
    },
  });
  mobile = createMobileService({
    directory: dataDirectory,
    onStatus: status => notify('mobile:status-changed', status),
    onAction: action => {
      if (!sharedState?.active || !window || window.isDestroyed()) return false;
      notify('mobile:action', action);
      return true;
    },
  });
  configureMedia();
  registerApi();
  await createWindow();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return;
    privacy.showInteractive();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    model?.close();
    void playback?.stop();
    void voice?.close();
    void mobile?.stop();
  });
  app.on('will-quit', () => privacy?.dispose());
  app.whenReady().then(init).catch(error => {
    dialog.showErrorBox(productName + '无法启动', error.message);
    app.exit(1);
  });
}
