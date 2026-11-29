import { captureMicrophone, connectAudio } from '/audio.js';
import { contextPage, guideList, guidePage, historyList, historyPage, homePage, knowledgeList, servicesPage, sessionPage, settingsPage, thinkingHelp } from '/pages.js';
import { PracticeSession, modes } from '/session.js';
import { ScreenshotSession } from '/capture.js';
import { button, confirm, dateText, empty, errorText, html, ico, markdown, showModal, toast } from '/view.js';

const api = window.practice;
const workspace = document.querySelector('#workspace');
const navItems = [...document.querySelectorAll('[data-nav]')];
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const validPages = new Set(['home', 'session', 'context', 'history', 'services', 'settings', 'guide']);
const maxAttachments = 6;
const state = {
  page: '', settings: null, secretStatus: {}, history: [], historyQuery: '',
  selected: new Set(), knowledge: [], phone: null, devices: [],
  selectedTurn: null, testAudio: null, paintQueued: false, homeMode: 0, showingVoice: null,
  windowStatus: null, systemPromptDefaults: {}, automaticThinkingFormat: 'omit',
};
const roles = { question: '问题', candidate: '练习者', speaker: '说话人' };
const escapeMessage = error => toast(errorText(error), 'error');

const exercise = new PracticeSession({
  getSettings: () => state.settings,
  onChange: queueLivePaint,
  onTurn: turn => { state.selectedTurn = turn.id; },
  onMeter: updateMeter,
  extraState: () => screenshots.state(),
  onScreenshot: send => { void captureScreenshot(send, true).catch(escapeMessage); },
  onFinish: async () => {
    screenshots.reset();
    go('home');
    try {
      await refreshRecords();
      if (state.page === 'home') render();
    } catch (error) { escapeMessage(error); }
  },
});

const screenshots = new ScreenshotSession({
  getSession: () => exercise,
  getSettings: () => state.settings,
  onChange: () => {
    updateAttachments();
    paintCaptureStatus();
    exercise.publish();
  },
  onError: escapeMessage,
});

function applyAppearance() {
  const { theme, fontSize, controlsOpacity, textOpacity } = state.settings.appearance;
  document.documentElement.dataset.theme = theme === 'system' ? (systemTheme.matches ? 'dark' : 'light') : theme;
  document.documentElement.style.setProperty('--answer-size', Math.min(24, Math.max(13, fontSize)) + 'px');
  document.documentElement.style.setProperty('--controls-opacity', controlsOpacity);
  document.documentElement.style.setProperty('--text-opacity', textOpacity);
}

function applySettings(result) {
  state.settings = result.settings;
  state.secretStatus = result.secretStatus;
  state.systemPromptDefaults = result.systemPromptDefaults || state.systemPromptDefaults;
  state.automaticThinkingFormat = result.automaticThinkingFormat || 'omit';
  applyAppearance();
}

function go(page) {
  if (window.location.hash === '#' + page) {
    route();
  } else {
    window.location.hash = page;
  }
}

function route() {
  if (!state.settings) return;
  const requested = location.hash.slice(1);
  const page = validPages.has(requested) && (requested !== 'session' || exercise.record) ? requested : 'home';
  if (state.page === 'services' && page !== 'services') void stopTestAudio();
  if (page === 'services' && state.page !== 'services') state.showingVoice = state.settings.voice.provider;
  state.page = page;
  document.body.dataset.page = page;
  render();
  workspace.scrollTop = 0;
  if (page === 'context') void refreshKnowledge().catch(escapeMessage);
  if (page === 'history') void refreshRecords().then(paintHistory).catch(escapeMessage);
  if (page === 'settings' && !state.devices.length) void readDevices().catch(() => {});
}

function render() {
  syncWindowPolicy();
  for (const nav of navItems) {
    if (nav.dataset.nav === (state.page === 'session' ? 'home' : state.page)) nav.setAttribute('aria-current', 'page');
    else nav.removeAttribute('aria-current');
  }
  if (state.page === 'session' && exercise.record) {
    workspace.innerHTML = sessionPage(exercise.record, exercise.demo, state.settings.practice.detailedAnswers || exercise.demo, state.settings.practice.predictNextQuestion);
    updateAttachments();
    paintLive();
    paintWindowStatus();
    paintCaptureStatus();
    return;
  }
  if (state.page === 'context') workspace.innerHTML = contextPage(state.settings, state.knowledge, state.systemPromptDefaults);
  if (state.page === 'history') {
    workspace.innerHTML = historyPage(state.historyQuery);
    paintHistory();
  }
  if (state.page === 'services') workspace.innerHTML = servicesPage(state.settings, state.secretStatus, state.showingVoice);
  if (state.page === 'settings') workspace.innerHTML = settingsPage(state.settings, state.devices, state.automaticThinkingFormat);
  if (state.page === 'guide') workspace.innerHTML = guidePage();
  if (state.page === 'home') workspace.innerHTML = homePage(state.settings, state.secretStatus, state.phone, state.homeMode, Boolean(exercise.record));
  paintWindowStatus();
}

function syncWindowPolicy() {
  const calibrating = exercise.record?.mode === 'speaker' && exercise.candidate === null;
  void api.window.session({ active: Boolean(exercise.record), visible: state.page === 'session' && !calibrating })
    .then(updateWindowStatus).catch(escapeMessage);
}

function updateWindowStatus(value) {
  state.windowStatus = value;
  paintWindowStatus();
}

function paintWindowStatus() {
  const value = state.windowStatus;
  if (!value) return;
  const button = document.querySelector('#window-input-button');
  if (button) {
    button.disabled = !state.settings.window.noFocusDuringSession;
    button.textContent = button.disabled ? '输入已开启' : value.focusable ? '恢复不抢焦点' : '允许输入';
    button.setAttribute('aria-pressed', String(value.inputOverride));
  }
  const status = document.querySelector('#window-privacy-status');
  if (status) status.textContent = [
    '捕获保护' + (value.captureProtection ? '已开启' : '已关闭'),
    '鼠标穿透' + (value.mouseThrough ? '已开启' : '已关闭'),
    ...value.warnings,
  ].join('。');
}

async function start(mode, demo = false) {
  if (!Object.hasOwn(modes, mode)) return;
  if (exercise.record) {
    go('session');
    toast('当前练习仍在进行。结束后可以开启新的练习。');
    return;
  }
  screenshots.reset();
  state.selectedTurn = null;
  exercise.start(mode, demo);
  go('session');
  if (mode === 'vision' && !demo && state.settings.practice.autoScreenshot) {
    const record = exercise.record;
    const sources = await api.capture.sources();
    const primary = sources.find(source => source.id.startsWith('screen:'));
    if (record === exercise.record && primary) await screenshots.select(primary);
  }
  if (mode !== 'speaker') setTimeout(() => {
    if (state.windowStatus?.focusable) document.querySelector('#question')?.focus();
  }, 70);
}

function queueLivePaint() {
  screenshots.sync();
  if (state.paintQueued) return;
  state.paintQueued = true;
  requestAnimationFrame(() => {
    state.paintQueued = false;
    if (state.page === 'session') paintLive();
  });
}

function setContent(node, markup) {
  if (node.dataset.lastMarkup === markup) return;
  node.dataset.lastMarkup = markup;
  node.innerHTML = markup;
}

function answerMarkup(title, value, { theme = '', progress = false } = {}) {
  return `<article class="answer ${theme}"><h3>${html(title)}</h3>
    <div class="markdown">${value ? markdown(value) : `<p class="quiet-copy">${progress ? '正在生成…' : '还没有回答。'}</p>`}</div>
  </article>`;
}

function paintLive() {
  const record = exercise.record;
  const answers = document.querySelector('#answers-area');
  if (!record || !answers) return;
  const policyActive = record.mode !== 'speaker' || exercise.candidate !== null;
  if (state.windowStatus?.sessionActive !== policyActive) syncWindowPolicy();
  const { turns, transcript } = record;
  const selected = turns.find(turn => turn.id === state.selectedTurn) ?? turns.at(-1);
  const statusLabel = exercise.paused ? '已暂停' : exercise.audioStarting ? '正在连接语音' : exercise.channels.size ? '语音采集中' : exercise.demo ? '内置示例' : '练习中';
  const status = document.querySelector('#session-status');
  status.classList.toggle('ready', exercise.channels.size > 0);
  setContent(status, `<span class="status-dot"></span>${statusLabel}`);
  const turnCount = document.querySelector('#turn-count');
  turnCount.textContent = turns.length ? turns.length + ' 题' : '';
  setContent(document.querySelector('#turn-navigation'), turns.map((turn, i) => `<button type="button" class="turn-link"
    data-action="select-turn" data-id="${html(turn.id)}" aria-pressed="${selected?.id === turn.id}"
    aria-label="第 ${i + 1} 题 ${html(turn.question)}" title="${html(turn.question)}">${i + 1}</button>`).join(''));
  const answerMarkupValue = selected
    ? `<div class="current-question">${selected.kind === 'vision' ? ico('image') : ico('help')}<h3>${html(selected.question)}</h3></div>
       ${selected.error ? `<p class="info-line ${selected.status === 'error' ? 'error' : ''}">${html(selected.error)}</p>` : ''}
       ${selected.kind === 'vision' || state.settings.practice.detailedAnswers || selected.detail
          ? answerMarkup(selected.kind === 'vision' ? '图像解析' : '完整回答', selected.detail, { progress: selected.status === 'streaming' }) : ''}`
    : empty('等待第一道题', '从下方输入题目、添加图片，或开始语音练习。', 'spark');
  setContent(answers, answerMarkupValue);
  const predictionArea = document.querySelector('#prediction-area');
  if (predictionArea) {
    const predictionStatus = selected?.predictionStatus;
    document.querySelector('#prediction-status').textContent = predictionStatus === 'streaming' ? '生成中' : predictionStatus === 'done' ? '已生成' : predictionStatus === 'stopped' ? '已停止' : predictionStatus === 'error' ? '失败' : '';
    setContent(predictionArea, `${selected?.predictionError ? '<p class="info-line error">' + html(selected.predictionError) + '</p>' : ''}` +
      (selected?.prediction ? answerMarkup('下一问与简答', selected.prediction, { progress: predictionStatus === 'streaming' })
        : empty(predictionStatus === 'streaming' ? '正在预测下一问' : '等待问题', '根据最近几轮实际提问，预测下一问并给出简短回答。', 'spark')));
  }
  setContent(document.querySelector('#brief-area'), selected && record.mode !== 'vision'
    ? `${selected.error ? `<p class="info-line">${html(selected.error)}</p>` : ''}
       ${selected.kind !== 'vision' ? answerMarkup('简短回答', selected.brief, { theme: 'outline', progress: selected.status === 'streaming' })
       : !state.settings.practice.detailedAnswers ? answerMarkup('图像解析', selected.detail, { progress: selected.status === 'streaming' }) : ''}`
    : '');
  const log = document.querySelector('#transcript-log');
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 42;
  const rows = transcript.slice(-90).map(item => {
    const speaker = Number.isInteger(item.speakerId) && item.speakerId >= 0 ? item.speakerId : null;
    const candidate = speaker !== null && speaker === exercise.candidate;
    const label = (candidate ? '练习者' : roles[item.role] ?? '转录') + (speaker === null || candidate ? '' : ' ' + (speaker + 1));
    const action = record.mode === 'speaker' && speaker !== null && !candidate
      ? button('设为练习者', 'identify', { attributes: `data-speaker="${speaker}"` }) : '';
    return `<div class="log-row" data-role="${html(item.role)}"><div class="log-meta"><span>${label}</span><time>${dateText(item.createdAt)}</time></div>
      <p>${html(item.text)}</p>${action}</div>`;
  });
  for (const content of exercise.partial.values()) {
    if (content) rows.push(`<div class="log-row partial"><div class="log-meta"><span>识别中</span></div><p>${html(content)}</p></div>`);
  }
  setContent(log, rows.length ? rows.join('') : empty('还没有转录', '输入文字或启动语音后，会显示对应内容。', 'mic'));
  if (nearBottom) log.scrollTop = log.scrollHeight;
  document.querySelector('#transcript-count').textContent = transcript.length ? `${transcript.length} 条` : '';
  const audio = document.querySelector('#audio-button');
  if (audio) {
    audio.disabled = exercise.paused || exercise.audioStarting;
    setContent(audio, ico('mic') + (exercise.audioStarting ? '连接中…' : exercise.channels.size ? '停止语音' : '开始语音'));
    document.querySelector('#audio-announcement').textContent = statusLabel;
  }
  const pause = document.querySelector('#pause-button');
  const pauseLabel = exercise.paused ? '继续' : '暂停';
  pause.setAttribute('aria-label', pauseLabel);
  pause.title = pauseLabel;
  setContent(pause, ico(exercise.paused ? 'play' : 'pause'));
  document.querySelector('#send-question').disabled = exercise.paused || exercise.finishing;
  updateMeter();
  paintCaptureStatus();
}

function updateMeter() {
  const meter = document.querySelector('#audio-meter');
  if (meter) meter.value = Math.min(1, Math.max(0, ...exercise.meter.values()) * 4);
}

function updateAttachments() {
  const node = document.querySelector('#attachments');
  if (!node) return;
  node.hidden = screenshots.attachments.length === 0;
  node.innerHTML = screenshots.attachments.map(({ data, label }, i) => `<div class="attachment">
    <img src="${html(data)}" alt=""><span>${html(label)}</span>
    <button type="button" class="icon-button" data-action="remove-attachment" data-index="${i}" aria-label="移除 ${html(label)}">${ico('close')}</button>
  </div>`).join('');
}

function paintCaptureStatus() {
  const label = document.querySelector('#capture-source');
  if (label) label.textContent = screenshots.source
    ? screenshots.source.name + (screenshots.state().autoScreenshot ? ' · 自动截图中' : '')
    : '请先选择截图来源';
  const cache = document.querySelector('#screenshot-cache');
  if (cache) cache.textContent = '截图进入缓存' + (screenshots.attachments.length ? ` (${screenshots.attachments.length})` : '');
  for (const button of document.querySelectorAll('[data-action="capture"], [data-action="capture-send"]')) {
    button.disabled = !exercise.record || exercise.paused || screenshots.busy;
  }
  const setup = document.querySelector('#speaker-setup');
  if (setup) setup.hidden = exercise.candidate !== null;
}

async function readAttachments(files) {
  const record = exercise.record;
  for (const file of files) {
    if (!record || record !== exercise.record) break;
    if (screenshots.attachments.length >= maxAttachments) {
      toast('每道题最多添加 6 张图像。', 'error');
      break;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) {
      toast('选择 20 MB 以内的 JPEG、PNG 或 WebP 图片。', 'error');
      continue;
    }
    try {
      const bitmap = await createImageBitmap(file);
      const ratio = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      if (record === exercise.record && screenshots.attachments.length < maxAttachments) {
        screenshots.addImage(canvas.toDataURL('image/jpeg', state.settings.practice.jpegQuality / 100), file.name);
      }
    } catch { toast('无法读取 ' + file.name, 'error'); }
  }
  updateAttachments();
}

async function chooseSource() {
  const found = await api.capture.sources();
  if (!found.length) {
    toast('没有发现可共享的画面。', 'error');
    return null;
  }
  const selected = await showModal('选择要截取的画面', `
    <p class="modal-description">选择你要添加到本次练习的屏幕或窗口。</p>
    <div class="source-grid">${found.map(item => `<button class="source-choice" value="${html(item.id)}">
      ${item.thumbnail ? `<img src="${html(item.thumbnail)}" alt="">` : `<div class="source-placeholder">${ico('image')}</div>`}
      <span>${html(item.name)}</span></button>`).join('')}</div>`, { wide: true });
  return found.find(item => item.id === selected) ?? null;
}

async function selectCaptureSource() {
  if (!exercise.record || exercise.paused) return false;
  const record = exercise.record;
  await api.window.show();
  const selected = await chooseSource();
  if (!selected || record !== exercise.record || exercise.paused) return false;
  return screenshots.select(selected);
}

async function captureScreenshot(send, fromPhone = false) {
  const record = exercise.record;
  if (!record || exercise.paused) return;
  if (!screenshots.source && (fromPhone || !await selectCaptureSource())) return;
  if (record !== exercise.record) return;
  const input = document.querySelector('#question');
  if (await screenshots.capture(send, send ? input?.value || '' : '')) {
    if (send && input) input.value = '';
    if (!send) toast('已缓存画面。');
  }
}

function sendQuestion(form) {
  const input = form.elements.question;
  const images = [...screenshots.attachments];
  const turn = exercise.ask(input.value, images.map(item => item.data));
  if (turn) {
    input.value = '';
    if (images.length) screenshots.submitted(turn, images);
  }
}

function formValues(form) {
  return new FormData(form);
}

async function saveServices(form, renderAfter) {
  const data = formValues(form);
  const settings = structuredClone(state.settings);
  settings.model.baseUrl = data.get('baseUrl').trim();
  settings.model.name = data.get('modelName').trim();
  const voice = settings.voice;
  voice.provider = data.get('voiceProvider');
  for (const key of ['aliyunModel', 'aliyunEndpoint', 'language', 'tencentAppId', 'tencentEngine']) voice[key] = data.get(key).trim();
  const secrets = Object.fromEntries(['modelKey', 'aliyunKey', 'tencentSecretId', 'tencentSecretKey'].map(key => [key, data.get(key).trim()]));
  applySettings(await api.settings.save({ settings, secrets }));
  for (const [key, value] of Object.entries(secrets)) {
    if (value) {
      form.elements[key].value = '';
      form.elements[key].placeholder = '••••••••••••••••••••••••••••••••';
    }
  }
  if (renderAfter) render();
}

async function savePreferences(form) {
  const data = formValues(form);
  const settings = structuredClone(state.settings);
  for (const key of ['useMic', 'usePlayback']) settings.voice[key] = data.has(key);
  settings.voice.microphoneId = data.get('microphoneId');
  for (const key of ['playbackPauseMs', 'microphonePauseMs', 'micGateDb']) settings.voice[key] = Number(data.get(key));
  for (const key of ['includeImageSummary', 'detailedAnswers', 'predictNextQuestion']) settings.practice[key] = data.has(key);
  settings.practice.jpegQuality = Number(data.get('jpegQuality'));
  settings.practice.autoScreenshot = data.has('autoScreenshot');
  for (const key of ['screenshotIntervalSec', 'screenshotChangeThreshold']) settings.practice[key] = Number(data.get(key));
  settings.model.thinkingParameter = data.get('thinkingParameter');
  for (const key of ['briefThinking', 'detailThinking', 'visionThinking', 'predictionThinking']) settings.model[key] = form.elements[key].checked;
  for (const key of ['contextTurns', 'maxTokens']) settings.model[key] = Number(data.get(key));
  settings.appearance.theme = data.get('theme');
  settings.appearance.fontSize = Number(data.get('fontSize'));
  for (const key of ['controlsOpacity', 'textOpacity']) settings.appearance[key] = Number(data.get(key));
  for (const key of ['captureProtection', 'hideFromTaskbar', 'noFocusDuringSession', 'alwaysOnTop']) {
    settings.window[key] = data.has(key);
  }
  for (const key of Object.keys(settings.shortcuts)) settings.shortcuts[key] = data.get(key).trim();
  applySettings(await api.settings.save({ settings }));
  if (!settings.practice.predictNextQuestion) { exercise.cancelPredictions(); exercise.changed(); }
  screenshots.autoBlocked = false;
  screenshots.sync();
}

async function saveContext(form, directory) {
  const data = formValues(form);
  const settings = structuredClone(state.settings);
  for (const key of ['profile', 'briefPrompt', 'detailPrompt', 'visionPrompt', 'predictionPrompt']) settings.context[key] = data.get(key);
  if (directory !== undefined) settings.context.knowledgePath = directory;
  applySettings(await api.settings.save({ settings }));
  for (const key of ['briefPrompt', 'detailPrompt', 'visionPrompt', 'predictionPrompt']) {
    if (form.elements[key]) form.elements[key].value = state.settings.context[key];
  }
}

async function refreshKnowledge() {
  state.knowledge = await api.knowledge.list();
  const target = document.querySelector('#knowledge-list');
  if (target) target.innerHTML = knowledgeList(state.knowledge);
}

async function readDevices(request = false) {
  if (request) {
    const stream = await captureMicrophone();
    try {
      state.devices = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default');
    } finally {
      stream.getTracks().forEach(track => track.stop());
    }
  } else {
    state.devices = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default');
  }
  const picker = workspace.querySelector('select[name="microphoneId"]');
  if (picker) {
    const selected = picker.value;
    picker.replaceChildren(new Option('Windows 默认麦克风', ''),
      ...state.devices.map((device, i) => new Option(device.label || `输入设备 ${i + 1}`, device.deviceId)));
    if (selected && !state.devices.some(device => device.deviceId === selected)) picker.add(new Option('上次选择的麦克风', selected));
    picker.value = selected;
  }
}

async function stopTestAudio() {
  const test = state.testAudio;
  if (!test) return;
  if (!test.stopping) test.stopping = (async () => {
    clearTimeout(test.timer);
    test.stream?.getTracks().forEach(track => track.stop());
    await test.connection?.stop();
    await api.voice.stop(test.id).catch(() => {});
    if (state.testAudio === test) state.testAudio = null;
  })();
  await test.stopping;
}

function speechResult(message, failed = false) {
  const element = document.querySelector('#speech-result');
  if (!element) return;
  element.textContent = message;
  element.hidden = false;
  element.classList.toggle('error', failed);
}

const confirmPlayback = () => confirm('开启系统声音采集', '采集当前 Windows 默认播放设备的声音，并发送给配置的语音服务。', '开始采集');

async function testSpeech(device, form) {
  if (state.testAudio) {
    await stopTestAudio();
    speechResult('已结束语音测试。');
    return;
  }
  if (exercise.channels.size || exercise.audioStarting) throw new Error('请先停止练习会话中的语音采集。');
  const test = { id: crypto.randomUUID(), connection: null, stream: null, timer: null, latest: '' };
  state.testAudio = test;
  try {
    await saveServices(form, false);
    if (device === 'playback' && !await confirmPlayback()) return;
    if (device === 'mic') {
      test.stream = await captureMicrophone(state.settings.voice.microphoneId);
    }
    if (state.testAudio !== test || test.stopping) return;
    speechResult('正在连接语音服务…');
    await api.voice.start({ channel: test.id, provider: state.showingVoice ?? state.settings.voice.provider, diarization: false,
      inputType: device === 'playback' ? 'playback' : 'microphone' });
    if (state.testAudio !== test || test.stopping) return;
    if (device === 'playback') {
      test.connection = { stop: () => api.capture.stopPlayback(test.id) };
      await api.capture.startPlayback(test.id);
    } else {
      test.connection = await connectAudio(test.stream, {
        onPcm: bytes => { if (state.testAudio === test) api.voice.push(test.id, bytes); },
        onEnded: () => void stopTestAudio(),
      });
    }
    if (test.stopping) {
      await test.connection.stop();
      return;
    }
    speechResult('正在测试。请说一句话，或播放一段声音。再次点测试可停止。');
    const stop = setTimeout(async () => {
      if (state.testAudio !== test) return;
      await stopTestAudio();
      speechResult(test.latest ? '测试收到转录：' + test.latest : '测试结束，未收到可识别的语音。');
    }, 15_000);
    test.timer = stop;
  } catch (error) {
    speechResult(errorText(error), true);
    await stopTestAudio();
  } finally {
    if (state.testAudio === test && !test.connection) await stopTestAudio();
    if (state.testAudio !== test && !test.connection) test.stream?.getTracks().forEach(track => track.stop());
  }
}

async function refreshRecords() {
  state.history = await api.history.list();
  for (const id of state.selected) if (!state.history.some(item => item.id === id)) state.selected.delete(id);
}

function filteredHistory() {
  const term = state.historyQuery.trim().toLocaleLowerCase();
  if (!term) return state.history;
  return state.history.filter(item => [
    item.title, ...item.turns.flatMap(turn => [turn.question, turn.brief, turn.detail, turn.prediction]), ...item.transcript.map(row => row.text),
  ].some(text => String(text).toLocaleLowerCase().includes(term)));
}

function paintHistory() {
  const target = document.querySelector('#history-results');
  if (!target) return;
  target.innerHTML = historyList(filteredHistory(), state.selected, exercise.record?.id);
  document.querySelector('#delete-history').disabled = !state.selected.size;
  document.querySelector('#export-history').disabled = !state.selected.size;
}

async function openRecord(id) {
  const item = state.history.find(record => record.id === id);
  if (!item) return;
  await showModal(item.title, `
    <p class="modal-description">${dateText(item.startedAt)} · ${item.turns.length} 题</p>
    <div class="record-detail">
      ${item.turns.length ? item.turns.map(turn => `<details class="faq">
        <summary>${html(turn.question === '[屏幕截图]' && turn.imageSummary ? turn.imageSummary : turn.question)}</summary>
        ${turn.brief ? answerMarkup('回答提纲', turn.brief, { theme: 'outline' }) : ''}
        ${turn.detail ? answerMarkup('完整回答', turn.detail) : ''}
        ${turn.prediction ? answerMarkup('预测简答', turn.prediction) : ''}
        ${!turn.brief && !turn.detail ? '<p>这道题没有已保存的回答。</p>' : ''}</details>`).join('') : ''}
      ${item.transcript.length ? `<details class="faq"><summary>转录记录（${item.transcript.length} 条）</summary>
        ${item.transcript.map(row => `<p><strong>${html(roles[row.role] ?? '转录')}</strong>　${html(row.text)}</p>`).join('')}</details>` : ''}
      ${!item.turns.length && !item.transcript.length ? empty('没有内容', '本次会话没有保存题目或转录。') : ''}
    </div>`, { wide: true });
}

async function renameRecord(id) {
  const item = state.history.find(record => record.id === id);
  if (!item || exercise.record?.id === id) return;
  const answer = await showModal('重命名练习', `<label class="field"><span>练习标题</span>
    <input id="record-name" maxlength="100" value="${html(item.title)}" autofocus></label>
    <div class="modal-actions"><button class="button subtle" value="cancel">取消</button><button class="button primary" value="save">保存</button></div>`);
  const title = document.querySelector('#record-name')?.value.trim();
  if (answer === 'save' && title) {
    await api.history.save({ ...item, title });
    await refreshRecords();
    paintHistory();
  }
}

function updatePhoneModal() {
  const node = document.querySelector('#phone-details');
  if (!node) return;
  const phone = state.phone;
  if (!phone?.active) {
    node.innerHTML = `<p class="modal-description">电脑和手机连接同一网络。开启后，用手机浏览器配对，便可查看进行中的练习。</p>
      <div class="modal-actions">${button('开启手机协作', 'phone-start', { type: 'primary', icon: 'phone' })}</div>`;
    return;
  }
  const waiting = phone.expiresAt > Date.now() && !phone.connected;
  node.innerHTML = `<p class="modal-description">${phone.connected ? '手机已连接。' : '在手机浏览器打开一个地址，然后输入配对码。'}</p>
    ${waiting ? `<span class="phone-pin" aria-label="配对码 ${html(phone.pin)}">${html(phone.pin)}</span>` : ''}
    <div class="phone-urls">${phone.urls.map(url => `<div><code>${html(url)}</code>
      ${button('复制', 'copy-url', { attributes: `data-url="${html(url)}"` })}</div>`).join('') || '<p>当前未发现局域网地址。</p>'}</div>
    <div class="modal-actions">${button('重新配对', 'phone-restart')}${button('停止协作', 'phone-stop', { type: 'danger-outline' })}</div>`;
}

async function openPhone() {
  state.phone = await api.mobile.status();
  const dismissal = showModal('手机协作', '<div id="phone-details"></div>');
  updatePhoneModal();
  await dismissal;
}

function refreshPhone(status) {
  state.phone = status;
  updatePhoneModal();
  if (state.page === 'home') render();
}

let closing = false;
async function closeWindow() {
  if (closing) return;
  closing = true;
  try {
    await exercise.finish();
    if (!exercise.record) {
      await api.window.session({ active: false, visible: false });
      await api.window.close();
    }
  } finally {
    closing = false;
  }
}

const actions = {
  'minimize-window': () => api.window.minimize(),
  'close-window': closeWindow,
  'toggle-window-input': () => api.window.toggleInput().then(updateWindowStatus),
  'previous-mode': () => changeHomeMode(-1),
  'next-mode': () => changeHomeMode(1),
  'browse-provider': async target => {
    await stopTestAudio();
    await saveServices(target.form, false);
    if (state.page !== 'services') return;
    state.showingVoice = state.showingVoice === 'aliyun' ? 'tencent' : 'aliyun';
    render();
    workspace.querySelector(`[aria-label="${target.getAttribute('aria-label')}"]`)?.focus();
  },
  start: target => start(target.dataset.mode),
  demo: () => start('interview', true),
  continue: () => go('session'),
  finish: () => exercise.finish(),
  pause: () => exercise.togglePause(),
  'clear-context': () => exercise.clearContext(),
  'toggle-audio': () => exercise.channels.size ? exercise.stopAudio() : exercise.startAudio(confirmPlayback),
  capture: () => captureScreenshot(false),
  'capture-send': () => captureScreenshot(true),
  'select-capture': selectCaptureSource,
  'remove-attachment': target => screenshots.remove(Number(target.dataset.index)),
  identify: target => exercise.identifyCandidate(Number(target.dataset.speaker)),
  'select-turn': target => { state.selectedTurn = target.dataset.id; paintLive(); },
  phone: openPhone,
  'phone-start': async () => { refreshPhone(await api.mobile.start()); exercise.publish(); },
  'phone-stop': async () => { await api.mobile.stop(); refreshPhone(await api.mobile.status()); },
  'phone-restart': async () => { await api.mobile.stop(); refreshPhone(await api.mobile.start()); exercise.publish(); },
  'copy-url': async target => { await navigator.clipboard.writeText(target.dataset.url); toast('已复制连接地址。'); },
  'preset-deepseek': target => {
    const form = target.form;
    form.elements.baseUrl.value = 'https://api.deepseek.com';
    if (!form.elements.modelName.value.trim()) form.elements.modelName.value = 'deepseek-flash';
    toast('已填入 DeepSeek 官方地址和模型。请保存并测试连接。');
  },
  'test-model': async target => {
    if (!target.form.elements.baseUrl.value.trim()) {
      target.form.elements.baseUrl.focus();
      throw new Error('请填写「API 基础地址」，或点击「填入 DeepSeek 官方配置」。灰色示例文字不会自动保存。');
    }
    if (!target.form.elements.modelName.value.trim()) {
      target.form.elements.modelName.focus();
      throw new Error('请填写「模型」名称。使用 DeepSeek 官方服务时，可点击上方按钮填入。');
    }
    await saveServices(target.form, false);
    await api.model.test();
    toast('对话模型连接成功。');
  },
  'test-speech': target => testSpeech(target.form.elements.speechDevice.value, target.form),
  'clear-keys': async () => {
    if (!await confirm('清除所有密钥', '本机保存的对话和语音密钥将被删除。', '清除密钥', true)) return;
    await stopTestAudio();
    const secrets = { modelKey: null, aliyunKey: null, tencentSecretId: null, tencentSecretKey: null };
    applySettings(await api.settings.save({ settings: state.settings, secrets }));
    render();
    toast('已清除密钥。');
  },
  'reset-system-prompt': target => {
    const kind = target.dataset.kind;
    if (!Object.hasOwn(state.systemPromptDefaults, kind)) return;
    target.form.elements[kind + 'Prompt'].value = state.systemPromptDefaults[kind];
    toast('已填入默认系统提示词，保存后生效。');
  },
  'choose-knowledge': async target => {
    const directory = await api.knowledge.choose();
    if (!directory) return;
    await saveContext(target.form, directory);
    await refreshKnowledge();
    render();
    toast('已更新资料目录。');
  },
  'remove-knowledge': async target => {
    await saveContext(target.form, '');
    state.knowledge = [];
    render();
  },
  'refresh-knowledge': refreshKnowledge,
  'read-knowledge': async target => {
    const result = await api.knowledge.read(target.dataset.id);
    await showModal(result.name, `<p class="modal-description">${html(result.description)}</p>
      <div class="markdown preview">${markdown(result.content)}</div>`, { wide: true });
  },
  'reveal-knowledge': target => api.knowledge.reveal(target.dataset.id),
  'refresh-devices': async () => { await readDevices(true); toast('已刷新输入设备。'); },
  reset: async () => {
    if (!await confirm('恢复偏好设置', '恢复默认偏好，保留训练资料、密钥和记录。', '恢复')) return;
    applySettings(await api.settings.reset());
    render();
    toast('已恢复默认偏好。');
  },
  'clear-local': async () => {
    if (exercise.record) throw new Error('请先结束当前练习。');
    if (!await confirm('清除本机应用数据', '将永久删除本机训练记录、已保存的密钥和所有配置，然后退出应用。', '永久清除并退出', true)) return;
    await api.settings.clear(true);
    await api.window.close();
  },
  'open-record': target => openRecord(target.dataset.id),
  'rename-record': target => renameRecord(target.dataset.id),
  'export-history': async () => {
    if (await api.history.export([...state.selected])) toast('已导出 JSON。');
  },
  'delete-history': async () => {
    const ids = [...state.selected].filter(id => id !== exercise.record?.id);
    if (!ids.length || !await confirm('删除训练记录', `永久删除选中的 ${ids.length} 条记录？`, '永久删除', true)) return;
    await api.history.delete(ids);
    state.selected.clear();
    await refreshRecords();
    paintHistory();
    toast('已删除训练记录。');
  },
};

async function changeHomeMode(step) {
  state.homeMode = (state.homeMode + step + 3) % 3;
  render();
  if (state.homeMode === 1 && !state.phone?.active) {
    refreshPhone(await api.mobile.start());
    exercise.publish();
  }
}

document.addEventListener('click', async event => {
  const trigger = event.target.closest('[data-action]');
  if (!trigger || trigger.disabled) return;
  const action = actions[trigger.dataset.action];
  if (!action) return;
  trigger.disabled = true;
  try { await action(trigger); } catch (error) { escapeMessage(error); }
  finally { if (trigger.isConnected) trigger.disabled = false; }
});

workspace.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id === 'composer') {
    event.preventDefault();
    sendQuestion(form);
    return;
  }
  const submit = { 'services-form': () => saveServices(form, true), 'settings-form': () => savePreferences(form), 'context-form': () => saveContext(form) }[form.id];
  if (!submit) return;
  event.preventDefault();
  const trigger = event.submitter;
  if (trigger) trigger.disabled = true;
  try { await submit(); toast('已保存。'); }
  catch (error) { escapeMessage(error); }
  finally { if (trigger?.isConnected) trigger.disabled = false; }
});

workspace.addEventListener('input', event => {
  if (event.target.id === 'history-query') {
    state.historyQuery = event.target.value;
    paintHistory();
  } else if (event.target.id === 'guide-query') {
    document.querySelector('#guide-results').innerHTML = guideList(event.target.value.trim());
  }
});

workspace.addEventListener('change', event => {
  const target = event.target;
  if (target.name === 'thinkingParameter') {
    const disabled = target.value === 'omit' || (target.value === 'auto' && state.automaticThinkingFormat === 'omit');
    for (const key of ['briefThinking', 'detailThinking', 'visionThinking', 'predictionThinking']) target.form.elements[key].disabled = disabled;
    document.querySelector('#thinking-help').textContent = thinkingHelp(target.value, state.automaticThinkingFormat);
  } else if (target.name === 'useProvider') {
    target.form.elements.voiceProvider.value = target.value;
    void saveServices(target.form, false).then(() => {
      if (state.page === 'services' && target.isConnected) render();
    }).catch(escapeMessage);
  } else if (target.id === 'image-picker') {
    const files = [...target.files];
    target.value = '';
    void readAttachments(files);
  } else if (target.id === 'select-history') {
    for (const item of filteredHistory().filter(item => item.id !== exercise.record?.id)) {
      if (target.checked) state.selected.add(item.id);
      else state.selected.delete(item.id);
    }
    paintHistory();
  } else if (target.dataset.recordId) {
    if (target.checked) state.selected.add(target.dataset.recordId);
    else state.selected.delete(target.dataset.recordId);
    paintHistory();
  }
});

document.addEventListener('keydown', event => {
  if (exercise.record?.mode === 'speaker' && exercise.candidate === null && event.key.toLowerCase() === 'y' &&
      !event.target.matches('input,textarea,select')) {
    const last = exercise.record.transcript.findLast(row => Number.isInteger(row.speakerId) && row.speakerId >= 0);
    if (last) exercise.identifyCandidate(last.speakerId);
  }
  if (state.page !== 'session' || event.isComposing || !event.ctrlKey || event.key !== 'Enter' || document.querySelector('#modal').open) return;
  const binding = event.shiftKey ? 'screenshotCache' : 'screenshotSend';
  if (state.windowStatus?.shortcuts[binding]?.registered) return;
  event.preventDefault();
  void captureScreenshot(!event.shiftKey).catch(escapeMessage);
});

api.voice.onEvent(event => {
  const test = state.testAudio;
  if (!test || event.channel !== test.id) return;
  if (event.type === 'partial' || event.type === 'final') {
    test.latest = event.text;
    speechResult('已收到转录：' + event.text);
  } else if (event.type === 'error') {
    speechResult(event.message, true);
    void stopTestAudio();
  }
});
api.mobile.onStatus(refreshPhone);
api.window.onStatus(updateWindowStatus);
api.window.onClose(() => void closeWindow().catch(escapeMessage));
api.window.onAction(action => {
  void handleWindowAction(action).catch(escapeMessage);
});

async function handleWindowAction(action) {
  if (action === 'emergencyClear') {
    screenshots.reset();
    await exercise.discard();
    await stopTestAudio();
    await api.settings.clear(true);
    await api.window.session({ active: false, visible: false });
    await api.window.close();
    return;
  }
  if (action === 'toggleTheme') {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applySettings(await api.settings.save({ settings: { appearance: { theme } } }));
    return;
  }
  if (!exercise.record || document.querySelector('#modal').open) return;
  if (action === 'screenshotSend' || action === 'screenshotCache') {
    await captureScreenshot(action === 'screenshotSend');
  } else if (action === 'previousAnswer' || action === 'nextAnswer') {
    const turns = exercise.record.turns;
    const index = Math.max(0, turns.findIndex(turn => turn.id === state.selectedTurn));
    const next = Math.min(turns.length - 1, Math.max(0, index + (action === 'previousAnswer' ? -1 : 1)));
    state.selectedTurn = turns[next]?.id;
    paintLive();
  } else if (action === 'scrollUp' || action === 'scrollDown') {
    document.querySelector('#answers-area')?.scrollBy({ top: action === 'scrollUp' ? -220 : 220, behavior: 'smooth' });
  }
}

let splitDrag = null;
function setSplit(node, value) {
  const ratio = Math.min(Number(node.getAttribute('aria-valuemax')) || 72, Math.max(20, Math.round(value)));
  node.setAttribute('aria-valuenow', String(ratio));
  node.parentElement.style.setProperty('--detail-width', ratio + '%');
}
workspace.addEventListener('pointerdown', event => {
  const splitter = event.target.closest('.answer-splitter');
  if (!splitter) return;
  splitDrag = splitter;
  splitter.setPointerCapture(event.pointerId);
  event.preventDefault();
});
workspace.addEventListener('pointermove', event => {
  if (!splitDrag) return;
  const bounds = splitDrag.parentElement.getBoundingClientRect();
  const predictionWidth = splitDrag.parentElement.querySelector('.prediction-panel')?.getBoundingClientRect().width || 0;
  setSplit(splitDrag, 100 * (bounds.right - predictionWidth - event.clientX) / bounds.width);
});
workspace.addEventListener('pointerup', () => { splitDrag = null; });
workspace.addEventListener('pointercancel', () => { splitDrag = null; });
workspace.addEventListener('keydown', event => {
  if (!event.target.matches('.answer-splitter') || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  setSplit(event.target, Number(event.target.getAttribute('aria-valuenow')) + (event.key === 'ArrowLeft' ? 2 : -2));
});
window.addEventListener('hashchange', route);
systemTheme.addEventListener('change', () => { if (state.settings) applyAppearance(); });

async function boot() {
  const [loaded, records, phone, windowStatus] = await Promise.all([api.settings.load(), api.history.list(), api.mobile.status(), api.window.status()]);
  applySettings(loaded);
  state.history = records;
  state.phone = phone;
  state.windowStatus = windowStatus;
  route();
}

void boot().catch(error => {
  workspace.innerHTML = empty('训练台加载失败', errorText(error), 'help');
});
