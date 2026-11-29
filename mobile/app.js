const connection = document.getElementById('connection');
const pairPanel = document.getElementById('pair-panel');
const pairForm = document.getElementById('pair-form');
const pin = document.getElementById('pin');
const pairButton = document.getElementById('pair-button');
const pairMessage = document.getElementById('pair-message');
const practicePanel = document.getElementById('practice-panel');
const sessionMode = document.getElementById('session-mode');
const sessionTitle = document.getElementById('session-title');
const sessionDescription = document.getElementById('session-description');
const sessionActions = document.getElementById('session-actions');
const actionButtons = [...sessionActions.querySelectorAll('button')];
const actionMessage = document.getElementById('action-message');
const answers = document.getElementById('answers');
const viewButtons = [...answers.querySelectorAll('[data-view]')];
const jump = document.getElementById('jump');
const select = document.getElementById('question-jump');
const emptyTurns = document.getElementById('empty-turns');
const list = document.getElementById('turns');
const questionForm = document.getElementById('question-form');
const question = document.getElementById('question');
const questionButton = document.getElementById('question-button');
const captureControls = document.getElementById('capture-controls');
const captureButtons = [...captureControls.querySelectorAll('[data-capture-action]')];
const cacheCount = document.getElementById('cache-count');
const captureDescription = document.getElementById('capture-description');
const captureStatus = document.getElementById('capture-status');

const turnsById = new Map();
let state = { active: false, turns: [] };
let stream = null;
let connected = false;
let working = false;
let pairing = false;
let lastProbe = 0;
let jumpSignature = '';

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function showMessage(node, text, error = false) {
  node.hidden = !text;
  node.dataset.error = String(error);
  setText(node, text);
}

function setConnection(label, nextConnected = false) {
  connected = nextConnected;
  connection.dataset.connected = String(connected);
  setText(connection, label);
  refreshControls();
}

function refreshControls() {
  const available = connected && state.active && !working;
  for (const button of actionButtons) button.disabled = !available;
  for (const button of captureButtons) button.disabled = !available || state.paused || !state.captureReady;
  questionButton.disabled = !available || state.paused || !question.value.trim();
  pairButton.disabled = pairing || !/^\d{6}$/.test(pin.value);
}

function makeResponse(name, className) {
  const box = document.createElement('section');
  box.className = `response ${className}`;
  const title = document.createElement('h4');
  title.textContent = name;
  const text = document.createElement('p');
  box.append(title, text);
  return { box, text };
}

function makeTurn() {
  const element = document.createElement('li');
  element.className = 'turn panel';
  const heading = document.createElement('h3');
  heading.className = 'turn-title';
  heading.tabIndex = -1;
  const status = document.createElement('p');
  status.className = 'turn-status';
  const responses = document.createElement('div');
  responses.className = 'responses';
  const brief = makeResponse('精要回答', 'response-brief');
  const detail = makeResponse('详细回答', 'response-detail');
  const prediction = makeResponse('预测简答 · 供提前准备', 'response-prediction');
  responses.append(brief.box, detail.box, prediction.box);
  element.append(heading, status, responses);
  return { element, heading, status, brief, detail, prediction };
}

function turnLabel(turn) {
  if (turn.question) return turn.question;
  return turn.kind === 'vision' ? '图像练习' : '练习题';
}

function fillTurn(entry, turn) {
  setText(entry.heading, turnLabel(turn));
  const failed = ['failed', 'error'].includes(turn.status);
  const pending = ['queued', 'loading', 'pending', 'working', 'streaming', 'generating', 'running'].includes(turn.status);
  const candidate = ['candidate', 'context'].includes(turn.kind) || turn.status === 'context';
  let status = '';
  if (failed) status = '电脑生成失败';
  else if (pending) status = '正在整理回答…';
  else if (candidate) status = '练习者转录';
  else if (turn.status === 'saved') status = '题目已保存';
  showMessage(entry.status, status, failed);
  entry.element.dataset.brief = String(Boolean(turn.brief));
  entry.element.dataset.detail = String(Boolean(turn.detail));
  entry.brief.box.hidden = !turn.brief;
  entry.detail.box.hidden = !turn.detail;
  setText(entry.brief.text, turn.brief || '');
  setText(entry.detail.text, turn.detail || '');
  entry.prediction.box.hidden = !turn.prediction && turn.predictionStatus !== 'streaming';
  setText(entry.prediction.text, turn.prediction || '正在预测下一问…');
}

function renderTurns(turns) {
  emptyTurns.hidden = turns.length > 0;
  jump.hidden = turns.length < 2;
  const seen = new Set();
  let next = list.firstElementChild;
  for (const turn of turns) {
    if (seen.has(turn.id)) continue;
    seen.add(turn.id);
    const entry = turnsById.get(turn.id) || makeTurn();
    turnsById.set(turn.id, entry);
    fillTurn(entry, turn);
    entry.element.dataset.selected = String(turn.id === state.selectedQuestionId);
    if (entry.element === next) next = next.nextElementSibling;
    else list.insertBefore(entry.element, next);
  }
  for (const [id, entry] of turnsById) {
    if (seen.has(id)) continue;
    entry.element.remove();
    turnsById.delete(id);
  }
  const signature = JSON.stringify(turns.map((turn) => [turn.id, turnLabel(turn).slice(0, 72)]));
  if (signature === jumpSignature) return;
  jumpSignature = signature;
  const options = turns.map((turn) => new Option(turnLabel(turn).replace(/\s+/g, ' ').slice(0, 72), turn.id));
  select.replaceChildren(new Option('选择一道题目', ''), ...options);
}

function render(next) {
  if (!next || !Array.isArray(next.turns)) return;
  if (state.active && !next.active) question.value = '';
  state = next;
  const modeLabel = { vision: '图文练习', speaker: '多角色演练', interview: '面试演练' }[state.mode];
  setText(sessionMode, state.active ? (modeLabel ?? '练习会话') : '等待演练开始');
  setText(sessionTitle, state.active ? (state.title || '练习进行中') : '电脑已配对');
  const guidance = state.active ? (state.paused ? '当前已暂停' : '') : '在电脑上开始演练后，题目和回答会同步显示在这里。';
  setText(sessionDescription, guidance);
  sessionDescription.hidden = !guidance;
  sessionActions.hidden = !state.active;
  captureControls.hidden = !state.active;
  setText(cacheCount, String(state.screenshotCacheCount || 0));
  setText(captureDescription, state.captureReady
    ? '截图会使用电脑上已选择的来源。'
    : '请先在电脑选择截图来源。');
  const deviceStatus = [
    state.autoScreenshot ? '自动截图已开启' : '',
    state.audioActive ? '电脑正在采集语音' : '',
    state.paused ? '当前已暂停' : '',
  ].filter(Boolean).join(' · ');
  setText(captureStatus, deviceStatus);
  captureStatus.hidden = !deviceStatus;
  setText(actionButtons[0], state.paused ? '继续' : '暂停');
  answers.hidden = !state.active;
  renderTurns(state.turns);
  refreshControls();
}

async function getSession() {
  return fetch('/api/session', { credentials: 'same-origin', cache: 'no-store' });
}

async function post(url, payload) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
}

async function errorLabel(response) {
  try {
    return (await response.json()).error || '请稍后重试。';
  } catch {
    return '请稍后重试。';
  }
}

function showPair(text = '', error = false) {
  stream?.close();
  stream = null;
  render({ active: false, turns: [] });
  pairPanel.hidden = false;
  practicePanel.hidden = true;
  showMessage(pairMessage, text, error);
  setConnection('待配对');
}

async function probeAfterDisconnect(expected) {
  if (Date.now() - lastProbe < 2500) return;
  lastProbe = Date.now();
  try {
    const response = await getSession();
    if (expected === stream && response.status === 401) showPair('配对已结束，请重新输入配对码。');
  } catch {
    // EventSource reconnects when the local link is reachable again.
  }
}

function connect(next) {
  stream?.close();
  pairPanel.hidden = true;
  practicePanel.hidden = false;
  setConnection('正在连接');
  render(next);
  const source = new EventSource('/api/events');
  stream = source;
  source.onopen = () => {
    if (stream === source) setConnection('已连接', true);
  };
  source.onmessage = (event) => {
    if (stream !== source) return;
    try {
      render(JSON.parse(event.data));
    } catch {
      showMessage(actionMessage, '同步内容暂时无法显示。', true);
    }
  };
  source.onerror = () => {
    if (stream !== source) return;
    setConnection('正在重连');
    void probeAfterDisconnect(source);
  };
  source.addEventListener('stopped', () => {
    if (stream === source) {
      showPair('电脑已关闭手机协作。重新开启后刷新此地址，已记住的配对会自动恢复。');
    }
  });
}

pairForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (pairing || !/^\d{6}$/.test(pin.value)) return;
  pairing = true;
  refreshControls();
  showMessage(pairMessage, '正在验证配对码…');
  try {
    const response = await post('/api/pair', { pin: pin.value });
    if (!response.ok) throw new Error(await errorLabel(response));
    const next = await response.json();
    pin.value = '';
    connect(next.state);
  } catch (error) {
    showPair(error.message === 'Failed to fetch' ? '暂时无法连接电脑，请检查局域网连接。' : error.message, true);
  } finally {
    pairing = false;
    refreshControls();
  }
});

pin.addEventListener('input', () => {
  pin.value = pin.value.replace(/\D/g, '').slice(0, 6);
  showMessage(pairMessage, '');
  refreshControls();
});
question.addEventListener('input', refreshControls);

async function doAction(type, text) {
  if (!connected || !state.active || working) return false;
  working = true;
  refreshControls();
  showMessage(actionMessage, '');
  try {
    const response = await post('/api/action', type === 'question' ? { type, text } : { type });
    if (response.status === 401) {
      showPair('配对已结束，请重新输入配对码。');
      return false;
    }
    if (!response.ok) throw new Error(await errorLabel(response));
    if (type === 'clear') showMessage(actionMessage, '上下文已清空。');
    if (type === 'screenshot') showMessage(actionMessage, '已向电脑提交截图提问。');
    if (type === 'screenshot-cache') showMessage(actionMessage, '已向电脑提交截图缓存。');
    return true;
  } catch (error) {
    showMessage(actionMessage, error.message === 'Failed to fetch' ? '暂时无法连接电脑。' : error.message, true);
    return false;
  } finally {
    working = false;
    refreshControls();
  }
}

for (const button of captureButtons) {
  button.addEventListener('click', () => void doAction(button.dataset.captureAction));
}

for (const button of actionButtons) {
  button.addEventListener('click', () => {
    const { action } = button.dataset;
    if (action === 'clear' && !window.confirm('后续回答将从新的上下文开始。清空上下文？')) return;
    if (action === 'finish' && !window.confirm('结束本次练习并返回首页？')) return;
    void doAction(action);
  });
}

questionForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = question.value.trim();
  if (text && await doAction('question', text) && question.value.trim() === text) question.value = '';
  refreshControls();
});

for (const button of viewButtons) {
  button.addEventListener('click', () => {
    list.dataset.view = button.dataset.view;
    for (const option of viewButtons) option.setAttribute('aria-pressed', String(option === button));
  });
}

select.addEventListener('change', () => {
  const entry = turnsById.get(select.value);
  select.value = '';
  if (!entry) return;
  entry.element.scrollIntoView({ block: 'start' });
  entry.heading.focus({ preventScroll: true });
});

async function restore() {
  try {
    const response = await getSession();
    if (!response.ok) {
      showPair(response.status === 401 ? '' : await errorLabel(response), response.status !== 401);
      return;
    }
    connect((await response.json()).state);
  } catch {
    showPair('暂时无法连接电脑，请检查局域网连接。', true);
  }
}

void restore();
