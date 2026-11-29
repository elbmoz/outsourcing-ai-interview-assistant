import { button, dateText, empty, heading, html, ico } from '/view.js';
import { modes } from '/session.js';

const homeModes = [
  ['纯电脑端提词', '在电脑上面试/笔试，在本应用看AI提词', 'grid'],
  ['电脑端面试笔试 + 手机端提词', '在电脑上面试，在手机、平板网页看电脑提词', 'phone'],
  ['手机端面试 + 电脑端提词', '在手机上面试，在本应用看AI提词', 'mic'],
];

export function homePage(settings, statuses, phone, mode, active) {
  const voice = settings.voice;
  const hasSpeech = voice.provider === 'aliyun' ? statuses.aliyunKey : voice.tencentAppId && statuses.tencentSecretId && statuses.tencentSecretKey;
  const configured = Boolean(settings.model.baseUrl && settings.model.name && hasSpeech);
  const [title, description, icon] = homeModes[mode];
  const waiting = mode === 1 && !phone?.connected;
  return `
    <section class="home-layout home-entry">
      <h1 class="sr-only">主页</h1>
      <div class="reference-carousel">
        ${button('‹', 'previous-mode', { attributes: 'aria-label="上一种提词方式"' })}
        <h2>请选择您的提词方式</h2>
        ${button('›', 'next-mode', { attributes: 'aria-label="下一种提词方式"' })}
      </div>
      <header class="mode-heading"><h2>${ico(icon)}${html(title)}</h2><p>${html(description)}</p></header>
      ${mode === 1 ? `<div class="home-pairing panel">${phone?.active
        ? `<dl><dt>地址</dt><dd>${phone.urls.map(url => `<code>${html(url)}</code>`).join(' ')}</dd>
                <dt>配对码</dt><dd>${html(phone.connected ? '—' : phone.pin || '—')}</dd></dl>
           <span>${phone.connected ? '手机已连接' : '等待手机连接…'}</span>
           ${button('手机协作', 'phone')}`
        : button('连接手机', 'phone', { icon: 'phone' })}</div>` : ''}
      <div class="home-actions">
        ${active ? button('返回当前练习', 'continue', { type: 'primary' }) : `
          ${button('开始面试', 'start', { type: 'primary', attributes: 'data-mode="' + (mode === 2 ? 'speaker' : 'interview') + '"' + (waiting ? ' disabled' : '') })}
          ${mode === 2 ? '' : button('开始笔试', 'start', { attributes: 'data-mode="vision"' + (waiting ? ' disabled' : '') })}`}
      </div>
      ${configured ? '' : '<p class="home-setup"><a href="#services">配置对话与语音模型</a></p>'}
    </section>`;
}

const field = (label, name, value, details = '', options = '') => `<label class="field"><span>${html(label)}</span>
  <input name="${name}" value="${html(value)}" ${options}>${details ? `<small>${html(details)}</small>` : ''}</label>`;
const select = (label, name, pairs, value, details = '') => `<label class="field"><span>${html(label)}</span>
  <select name="${name}">${pairs.map(([key, text]) => `<option value="${html(key)}"${key === value ? ' selected' : ''}>${html(text)}</option>`).join('')}</select>
  ${details ? `<small>${html(details)}</small>` : ''}</label>`;
const textarea = (label, name, value, placeholder = '', rows = 4) => `<label class="field"><span>${html(label)}</span>
  <textarea name="${name}" rows="${rows}" maxlength="12000" placeholder="${html(placeholder)}">${html(value)}</textarea></label>`;
const toggle = (label, name, checked, description = '', disabled = false) => `<label class="toggle-row"><span><strong>${html(label)}</strong>
  ${description ? `<small>${html(description)}</small>` : ''}</span>
  <input type="checkbox" class="switch" name="${name}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}></label>`;
const keyField = (label, name, present) => field(label, name, '', present ? '已在本机加密保存。留空会继续使用已保存的密钥。' : '',
  'type="password" autocomplete="off" maxlength="4096" placeholder="' + (present ? '••••••••••••••••••••••••••••••••' : '输入密钥') + '"');
const panelHeader = (title, description = '') => `<header class="form-heading"><h2>${html(title)}</h2>
  ${description ? `<p>${html(description)}</p>` : ''}</header>`;
const save = label => `<button type="submit" class="button primary">${html(label)}</button>`;

export function servicesPage(settings, statuses, showing) {
  const { model, voice } = settings;
  const complete = Boolean(model.baseUrl && model.name && (voice.provider === 'aliyun'
    ? statuses.aliyunKey : voice.tencentAppId && statuses.tencentSecretId && statuses.tencentSecretKey));
  const aliyun = showing === 'aliyun';
  return `
    <h1 class="reference-heading">${complete ? '配置已经完成' : 'API 配置'}</h1>
    <form id="services-form" class="page-form api-form">
      <section class="panel form-panel reference-form-panel">
        ${panelHeader('对话模型')}
        <div class="inline-controls">${button('填入 DeepSeek 官方配置', 'preset-deepseek')}</div>
        ${field('API 基础地址', 'baseUrl', model.baseUrl, '必须填写实际地址；灰色示例文字不会自动保存。支持基础地址或完整的 /chat/completions 地址。', 'type="url" maxlength="500" placeholder="https://api.deepseek.com"')}
        ${keyField('API 密钥', 'modelKey', statuses.modelKey)}
        ${field('模型', 'modelName', model.name, '请填写接口所要求的准确模型名称。', 'maxlength="200" placeholder="deepseek-flash"')}
      </section>
      <section class="panel form-panel reference-form-panel">
        <input type="hidden" name="voiceProvider" value="${html(voice.provider)}">
        <div class="reference-carousel">
          ${button('‹', 'browse-provider', { attributes: 'aria-label="上一个语音服务"' })}
          <div class="provider-title"><h2>语音识别 - ${aliyun ? '阿里云百炼' : '腾讯云'}</h2>
            <label>使用 <input type="radio" name="useProvider" value="${html(showing)}" ${showing === voice.provider ? 'checked' : ''}></label>
          </div>
          ${button('›', 'browse-provider', { attributes: 'aria-label="下一个语音服务"' })}
        </div>
        <p class="carousel-description">${aliyun ? '阿里云百炼按量计费，可选择相应地域的服务。' : '腾讯云支持通用识别和说话人分离。'}</p>
        <div class="provider-fields" data-provider="aliyun" ${aliyun ? '' : 'hidden'}>
          ${keyField('百炼 API 密钥', 'aliyunKey', statuses.aliyunKey)}
          ${field('WebSocket 地址', 'aliyunEndpoint', voice.aliyunEndpoint, '使用百炼服务所在地域的 WebSocket 地址。', 'maxlength="500"')}
          ${field('百炼模型', 'aliyunModel', voice.aliyunModel, '填写所用的实时语音模型名称。', 'maxlength="200"')}
          ${select('语音语言', 'language', [['zh', '中文 (zh)'], ['en', '英语 (en)'], ['ja', '日语 (ja)'], ['', '自动识别']], voice.language === 'yue' ? 'zh' : voice.language)}
        </div>
        <div class="provider-fields" data-provider="tencent" ${aliyun ? 'hidden' : ''}>
          ${field('AppID', 'tencentAppId', voice.tencentAppId, 'AppID 在腾讯云账号信息页查看。', 'inputmode="numeric" maxlength="30"')}
          <div class="field-grid">
            ${keyField('SecretId', 'tencentSecretId', statuses.tencentSecretId)}
            ${keyField('SecretKey', 'tencentSecretKey', statuses.tencentSecretKey)}
          </div>
          ${field('语音语言', 'tencentEngine', voice.tencentEngine, '识别引擎型号，例如 16k_zh。', 'maxlength="80" list="tencent-engines"')}
          <datalist id="tencent-engines"><option value="16k_zh">中文通用</option><option value="16k_en">英语</option><option value="16k_yue">粤语</option></datalist>
        </div>
        <div class="reference-test">
          <label for="speech-device">测试识别</label>
          <div class="test-row"><output id="speech-result" class="speech-result" role="status">点击「测试识别」开始</output>
            <select id="speech-device" name="speechDevice" aria-label="测试音频来源"><option value="mic">系统默认麦克风</option><option value="playback">扬声器</option></select>
            ${button('测试识别', 'test-speech')}
          </div>
          <small>从麦克风或扬声器采集声音，识别文本会显示在这里。</small>
        </div>
      </section>
      <div class="page-bottom">${button('清除已保存的密钥', 'clear-keys')}${button('保存并测试连接', 'test-model')}${save('保存 API 配置')}</div>
      <p class="quiet-copy">「保存并测试连接」测试上方的对话模型。语音识别请使用「测试识别」。</p>
    </form>`;
}

export function contextPage(settings, entries, promptDefaults = {}) {
  const context = settings.context;
  return `
    ${heading('AI 上下文', '')}
    <form id="context-form" class="page-form">
      <section class="panel form-panel">
        ${panelHeader('用户信息上下文')}
        ${textarea('目标岗位、项目背景与回答风格', 'profile', context.profile, '例如嵌入式开发岗位，回答优先结合电机控制项目。', 5)}
      </section>
      <section class="panel form-panel">
        ${panelHeader('系统提示词', '下方显示实际使用的完整提示词。修改后替换默认文本，保存后从下一次生成开始生效。留空保存会恢复默认值。')}
        <p class="quiet-copy">用户信息上下文会追加在所选提示词之后；详细回答还会按问题追加匹配的知识库资料。</p>
        ${[['brief', '简短回答系统提示词'], ['detail', '详细回答系统提示词'], ['vision', '图片解题系统提示词'], ['prediction', '预测简答系统提示词']].map(([kind, label]) => `
          <div class="prompt-editor">
            ${textarea(label, kind + 'Prompt', context[kind + 'Prompt'] || promptDefaults[kind] || '', '', 5)}
            ${button('恢复默认', 'reset-system-prompt', { attributes: 'data-kind="' + kind + '" aria-label="恢复' + label + '默认值"' })}
          </div>`).join('')}
      </section>
      <section class="panel form-panel">
        ${panelHeader('知识库', '导入包含 Markdown 文件的文件夹。生成完整回答时会选取相关资料。')}
        <div class="inline-controls">
          ${button('选择资料文件夹', 'choose-knowledge', { icon: 'folder' })}
          ${button('刷新', 'refresh-knowledge', { icon: 'refresh' })}
          ${context.knowledgePath ? button('移除目录', 'remove-knowledge') : ''}
        </div>
        ${context.knowledgePath ? `<p class="path">${html(context.knowledgePath)}</p>` : ''}
        <div id="knowledge-list">${knowledgeList(entries)}</div>
      </section>
      <div class="page-bottom">${save('保存训练资料')}</div>
    </form>`;
}

export function knowledgeList(entries) {
  if (!entries.length) return empty('当前没有资料', '选择资料文件夹后，符合条件的 Markdown 文件会出现在这里。', 'book');
  return `<ul class="data-list">${entries.map(entry => `<li><div><strong>${html(entry.name)}</strong>
    <small>${html(entry.description || entry.id)}</small></div>
    <div class="inline-controls">${button('预览', 'read-knowledge', { attributes: `data-id="${html(entry.id)}"` })}
    ${button('显示文件', 'reveal-knowledge', { attributes: `data-id="${html(entry.id)}"` })}</div></li>`).join('')}</ul>`;
}

const shortcutLabels = {
  toggleWindow: '显示／隐藏窗口', toggleMouse: '切换鼠标穿透',
  screenshotSend: '截图并发送', screenshotCache: '截图进入缓存',
  moveUp: '向上移动窗口', moveDown: '向下移动窗口', moveLeft: '向左移动窗口', moveRight: '向右移动窗口',
  scrollUp: '向上滚动回答', scrollDown: '向下滚动回答',
  previousAnswer: '上一条详细回答', nextAnswer: '下一条详细回答',
  toggleTheme: '切换明暗主题', quit: '保存并退出',
  emergencyClear: '紧急清除配置和记录并退出',
};

export function thinkingHelp(format, automaticFormat) {
  if (format === 'auto') return automaticFormat === 'thinking'
    ? '已识别 DeepSeek 官方接口：四个回答区默认明确关闭思考，可分别打开下方开关。'
    : '当前服务未自动识别思考参数，暂不发送思考指令。请先选择服务商支持的参数格式，再使用下方开关。';
  return format === 'omit'
    ? '不发送思考参数，将沿用服务商默认行为；下方四个开关暂不生效。'
    : '四个回答区默认关闭思考。打开某一区域的开关后，仅该区域的请求启用思考。';
}

export function settingsPage(settings, devices, automaticFormat = 'omit') {
  const { voice, appearance, practice, model, window: windowSettings, shortcuts } = settings;
  const inputPairs = [['', 'Windows 默认麦克风'], ...devices.map((device, i) => [device.deviceId, device.label || `输入设备 ${i + 1}`])];
  if (voice.microphoneId && !inputPairs.some(([id]) => id === voice.microphoneId)) inputPairs.push([voice.microphoneId, '上次选择的麦克风']);
  return `
    ${heading('设置', '')}
    <form id="settings-form" class="page-form">
      <section class="panel form-panel">
        ${panelHeader('音频输入', '语音练习开始后，可随时启动或停止采集。')}
        ${toggle('启用麦克风', 'useMic', voice.useMic, '适合口述题目，或在双输入时记录练习者的声音。')}
        ${toggle('启用系统声音', 'usePlayback', voice.usePlayback, '每次开始时确认采集当前 Windows 默认播放设备。')}
        <div class="field-grid">
          ${select('麦克风设备', 'microphoneId', inputPairs, voice.microphoneId)}
          ${field('扬声器断句静音时长（毫秒）', 'playbackPauseMs', voice.playbackPauseMs, '', 'type="number" min="300" max="3000" required')}
          ${field('麦克风断句静音时长（毫秒）', 'microphonePauseMs', voice.microphonePauseMs, '', 'type="number" min="300" max="3000" required')}
          ${field('扬声器门限（dBFS）', 'micGateDb', voice.micGateDb, '扬声器高于门限时暂时静音候选人麦克风，-80 关闭门控。', 'type="number" min="-80" max="0" required')}
        </div>
        <div class="form-actions">${button('刷新麦克风列表', 'refresh-devices', { icon: 'refresh' })}</div>
      </section>
      <section class="panel form-panel">
        ${panelHeader('回答与图像')}
        ${toggle('同时生成完整回答', 'detailedAnswers', practice.detailedAnswers, '语音或文字问题会分别生成简短提纲和完整回答。')}
        ${toggle('预测下一问并简答', 'predictNextQuestion', practice.predictNextQuestion, '在面试界面右侧增加预测区。每道文字或语音问题额外发起一次独立请求，最多参考最近8个问题；可关闭以减少用量。')}
        ${toggle('图像回答摘要纳入上下文', 'includeImageSummary', practice.includeImageSummary, '后续回答可引用图像题和回答摘要。原始图片随会话结束移除。')}
        ${select('思考参数格式', 'thinkingParameter', [['auto', '自动识别（DeepSeek 官方默认关闭）'], ['thinking', 'thinking.type（兼容此参数的服务）'], ['enable_thinking', 'enable_thinking（兼容此参数的服务）'], ['reasoning_effort', 'reasoning_effort（兼容此参数的模型）'], ['omit', '不发送参数（沿用服务商默认）']], model.thinkingParameter)}
        <p id="thinking-help" class="quiet-copy" role="status">${html(thinkingHelp(model.thinkingParameter, automaticFormat))}</p>
        ${[['brief', '简短回答'], ['detail', '详细回答'], ['vision', '截图回答'], ['prediction', '预测简答']].map(([kind,label]) => toggle(label+'启用思考',kind+'Thinking',model[kind+'Thinking'],'',model.thinkingParameter==='omit'||(model.thinkingParameter==='auto'&&automaticFormat==='omit'))).join('')}
        <div class="field-grid">
          ${field('参考的历史轮数', 'contextTurns', model.contextTurns, '', 'type="number" min="1" max="40" required')}
          ${field('回答长度上限（Token）', 'maxTokens', model.maxTokens, '', 'type="number" min="128" max="32768" required')}
          ${field('屏幕图像质量', 'jpegQuality', practice.jpegQuality, '', 'type="number" min="40" max="95" required')}
        </div>
      </section>
      <section class="panel form-panel">
        ${panelHeader('笔试自动截图', '进入笔试后按间隔检查画面，默认使用首个屏幕，可在会话中另选来源。检测到变化时发送新的问题。')}
        ${toggle('进入笔试后开启自动截图', 'autoScreenshot', practice.autoScreenshot)}
        <div class="field-grid">
          ${field('截图间隔（秒）', 'screenshotIntervalSec', practice.screenshotIntervalSec, '', 'type="number" min="2" max="120" required')}
          ${field('画面变化比例阈值', 'screenshotChangeThreshold', practice.screenshotChangeThreshold, '取值越小越敏感。自动截图独立处理当前画面，保留手动缓存。', 'type="number" min="0.001" max="1" step="0.001" required')}
        </div>
      </section>
      <section class="panel form-panel">
        ${panelHeader('外观')}
        <div class="field-grid">
          ${select('主题', 'theme', [['dark', '深色'], ['light', '浅色'], ['system', '跟随系统']], appearance.theme)}
          ${field('回答字号', 'fontSize', appearance.fontSize, '', 'type="number" min="13" max="24" required')}
          ${field('控件不透明度', 'controlsOpacity', appearance.controlsOpacity, '', 'type="number" min="0.25" max="1" step="0.05" required')}
          ${field('文字不透明度', 'textOpacity', appearance.textOpacity, '', 'type="number" min="0.5" max="1" step="0.05" required')}
        </div>
      </section>
      <section class="panel form-panel">
        ${panelHeader('窗口隐私', '捕获保护由 Windows 执行，具体共享软件的接收画面需要实测。')}
        ${toggle('屏幕捕获保护', 'captureProtection', windowSettings.captureProtection, '请求系统从支持的截图、录屏和共享方式中排除此窗口。')}
        ${toggle('隐藏任务栏入口', 'hideFromTaskbar', windowSettings.hideFromTaskbar, '通过快捷键或系统托盘显示窗口，重新打开程序也可恢复。')}
        ${toggle('会话窗口不抢焦点', 'noFocusDuringSession', windowSettings.noFocusDuringSession, '进入会话后不接收键盘焦点。若共享时开始面试后本机窗口消失，可关闭此项；屏幕捕获保护仍独立生效。')}
        ${toggle('窗口置顶', 'alwaysOnTop', windowSettings.alwaysOnTop)}
        <p class="quiet-copy" id="window-privacy-status" role="status"></p>
      </section>
      <section class="panel form-panel">
        ${panelHeader('键盘快捷键', '填写 Electron 格式的组合，例如 Control+Alt+H，留空可停用。保存后立即生效，冲突会显示提示。紧急清除会直接删除本机配置、密钥和历史并退出。')}
        <div class="field-grid">${Object.entries(shortcuts).map(([name, value]) =>
          field(shortcutLabels[name] || name, name, value, '', 'maxlength="100"')).join('')}</div>
      </section>
      <section class="panel form-panel">
        ${panelHeader('本地数据', '将练习记录、训练资料目录和密钥保存在本机。')}
        <div class="inline-controls">
          ${button('恢复偏好设置', 'reset')}${button('清除本机应用数据', 'clear-local', { type: 'danger-outline', icon: 'trash' })}
        </div>
      </section>
      <div class="page-bottom">${save('保存偏好设置')}</div>
    </form>`;
}

export function historyPage(query) {
  return `
    ${heading('历史记录', '')}
    <section class="panel history-panel">
      <div class="history-toolbar">
        <label class="search-field">${ico('search')}<input id="history-query" type="search" aria-label="搜索训练记录" placeholder="搜索练习标题和内容" value="${html(query)}"></label>
        <div class="inline-controls">
          ${button('导出', 'export-history', { icon: 'download', attributes: 'id="export-history" disabled' })}
          ${button('删除', 'delete-history', { icon: 'trash', attributes: 'id="delete-history" disabled' })}
        </div>
      </div>
      <div id="history-results"></div>
    </section>`;
}

export function historyList(rows, selected, activeId) {
  if (!rows.length) return empty('没有匹配的记录', '已保存的面试演练、图文题和转录都可以在这里回顾。', 'history');
  const selectable = rows.filter(row => row.id !== activeId);
  return `<div class="table-wrap"><table class="history-table"><thead><tr>
    <th scope="col"><input type="checkbox" id="select-history" aria-label="选择全部显示的记录"
      ${selectable.length && selectable.every(item => selected.has(item.id)) ? 'checked' : ''} ${selectable.length ? '' : 'disabled'}></th>
    <th scope="col">练习</th><th scope="col">类型</th><th scope="col">题目</th><th scope="col">开始时间</th><th scope="col"><span class="sr-only">操作</span></th>
    </tr></thead><tbody>${rows.map(item => `<tr>
      <td><input type="checkbox" data-record-id="${html(item.id)}" aria-label="选择 ${html(item.title)}"
        ${selected.has(item.id) ? 'checked' : ''} ${item.id === activeId ? 'disabled' : ''}></td>
      <td><button class="table-title" type="button" data-action="open-record" data-id="${html(item.id)}">${html(item.title)}</button></td>
      <td>${html(modes[item.mode]?.recordTitle ?? item.mode)}</td><td>${item.turns.length}</td><td>${dateText(item.startedAt)}</td>
      <td>${item.id === activeId ? '<span class="status">进行中</span>' : button('重命名', 'rename-record', { attributes: `data-id="${html(item.id)}"` })}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

export const guideEntries = [
  ['如何开始第一轮练习？', '在主页点「开始面试」。可以直接输入问题并保存记录。配置好对话模型后，提交新问题即可实时生成答案。'],
  ['如何转录麦克风或系统声音？', '先保存语音服务配置并测试识别，再在设置打开要用的输入。进入会话后点击「开始语音」。启用系统声音时需要确认采集 Windows 的默认播放设备。只启用麦克风时，麦克风输入会作为问题。'],
  ['如何标记多人练习的说话人？', '在主页切换到「手机端面试 + 电脑端提词」，进入会话并开始语音。说话人编号出现后，在对应的转录条目中点击「设为练习者」。'],
  ['如何用图片提问？', '在会话中选定截图来源后，点击「截图进入缓存」保存多屏内容，再用「截图并发送」将缓存与当前画面一起提交。成功完成回答后缓存清空，发送失败时保留。'],
  ['如何使用笔试自动截图？', '在设置里开启「进入笔试后开启自动截图」并保存。开始笔试后默认检查首个屏幕，可另选窗口或屏幕。同一画面不会重复请求，暂停后停止检查，继续后恢复。'],
  ['手机如何连接？', '主页切换到电脑加手机提词模式会开启局域网服务。手机连同一网络，用浏览器打开显示的地址并输入配对码。连接可记住 30 天。手机截图控制使用电脑已选定的来源。'],
  ['哪些数据会去外部服务？', '语音片段发给配置的语音服务。问题、上下文和附图发给配置的对话服务。会话历史和密钥保存在本机。'],
  ['哪些键盘快捷键可用？', '全局快捷键可以在设置中修改或清空停用。默认 Ctrl + 反斜杠 显示或隐藏窗口，Ctrl + M 切换鼠标穿透，Ctrl + Enter 截图并发送，Ctrl + Shift + Enter 截图进入缓存。窗口移动、答案切换、主题和退出也可配置。'],
  ['隐藏或鼠标穿透后如何恢复？', '使用显示窗口快捷键或鼠标穿透快捷键。也可以点击系统托盘图标恢复操作，或者再次打开程序找回已有窗口。'],
  ['会话输入框为什么不能打字？', '会话窗口不抢焦点开启时，点击右上方「允许输入」即可临时接收键盘输入。系统托盘菜单也有恢复操作入口。'],
  ['捕获保护如何验证？', '在设置中开启屏幕捕获保护，然后观察所用共享或录屏软件的接收画面。本机桌面捕获测试已验证开关生效，各共享平台仍需分别实测。'],
];

export function guidePage() {
  return `${heading('帮助和支持', '', button('查看示例', 'demo'))}
    <section class="panel product-about" aria-label="关于外包AI面试助手">
      <img src="/icon.png" alt="" width="48" height="48">
      <div><h2>外包AI面试助手</h2><p>面试提词 · 实时转录 · 图文解题</p><p>版本 1.0.7 · Windows 桌面版</p></div>
    </section>
    <section class="panel guide-panel">
      <label class="search-field">${ico('search')}<input id="guide-query" type="search" aria-label="搜索操作指南" placeholder="搜索指南"></label>
      <div id="guide-results">${guideList('')}</div>
    </section>`;
}

export function guideList(query) {
  const matches = guideEntries.filter(pair => pair.join(' ').toLowerCase().includes(query.toLowerCase()));
  return matches.length ? matches.map(([question, answer]) => `<details class="faq"><summary>${html(question)}</summary><p>${html(answer)}</p></details>`).join('')
    : empty('找不到相关步骤', '试试搜索「语音」「图片」或「手机」。', 'search');
}

export function sessionPage(record, demo, detailedAnswers, predictNextQuestion = true) {
  const mode = modes[record.mode];
  const written = record.mode === 'vision';
  const showPrediction = !written && predictNextQuestion;
  return `<header class="page-heading session-heading">
      <div class="session-tools">
        ${button('‹', 'finish', { attributes: 'aria-label="结束练习" title="结束练习并返回主页"' })}
        ${button('', 'pause', { icon: 'pause', attributes: 'id="pause-button" aria-label="暂停" title="暂停"' })}
        ${button('', 'clear-context', { icon: 'refresh', attributes: 'aria-label="清除上下文" title="清除上下文"' })}
      </div>
      <h1>${demo ? '面试练习示例' : html(mode.recordTitle)}</h1>
      <span id="session-status" class="status"><span class="status-dot"></span>练习中</span>
      ${button('允许输入', 'toggle-window-input', { attributes: 'id="window-input-button" title="临时允许本窗口接收键盘输入"' })}
    </header>
    ${demo ? '<p class="info-line">示例使用内置题目与回答，可以直接查看布局和操作。</p>' : ''}
    ${record.mode === 'speaker' ? '<section class="info-line" id="speaker-setup"><h2>声纹检测</h2><p>开始语音后说一句话，在对应转录旁点击「设为练习者」，或按 Y 选择最近的说话人。</p></section>' : ''}
    <div class="session-grid ${written || !detailedAnswers && !showPrediction ? 'single-column' : ''} ${showPrediction ? detailedAnswers ? 'with-prediction' : 'prediction-only' : ''}">
      <section class="panel transcript-panel" ${written ? 'hidden' : ''}>
        <div class="panel-heading"><h2>实时转录</h2><span class="quiet-copy" id="transcript-count"></span></div>
        ${written || demo ? '' : `<div class="audio-strip">
          ${button('开始语音', 'toggle-audio', { icon: 'mic', attributes: 'id="audio-button"' })}
          <meter id="audio-meter" min="0" max="1" value="0" aria-label="音量"></meter>
          <span class="sr-only" id="audio-announcement" aria-live="polite"></span>
        </div>`}
        <div class="transcript" id="transcript-log" role="log" aria-label="转录内容"></div>
        <div class="brief-area" id="brief-area"></div>
      </section>
      ${!written && detailedAnswers ? '<div class="answer-splitter" role="separator" aria-orientation="vertical" aria-label="调整回答侧栏宽度" aria-valuenow="38" aria-valuemin="20" aria-valuemax="' + (showPrediction ? '55' : '72') + '" tabindex="0"></div>' : ''}
      <section class="panel answer-panel" ${!written && !detailedAnswers ? 'hidden' : ''}>
        <div class="panel-heading"><h2>${written ? '笔试' : '详细回答'}</h2><span id="turn-count" class="quiet-copy"></span></div>
        <div class="turn-navigation" id="turn-navigation" aria-label="问题列表"></div>
        <div class="answers-area" id="answers-area"></div>
      </section>
      ${showPrediction ? `<section class="panel answer-panel prediction-panel" aria-label="预测简答区">
        <div class="panel-heading"><h2>预测简答</h2><span id="prediction-status" class="quiet-copy"></span></div>
        <p class="prediction-caption quiet-copy">根据最近问题推测，仅供提前准备</p>
        <div class="answers-area" id="prediction-area" aria-live="polite"></div>
      </section>` : ''}
    </div>
    <form id="composer" class="panel composer">
      <label class="sr-only" for="question">练习问题</label>
      <textarea id="question" name="question" rows="2" maxlength="4000" placeholder="输入要练习的问题"></textarea>
      <div id="attachments" class="attachments" hidden></div>
      <div class="capture-strip">${button('选择截图来源', 'select-capture', { icon: 'capture' })}<span class="quiet-copy" id="capture-source"></span></div>
      <div class="composer-actions">
        <div class="inline-controls">
          <label class="button subtle file-attach" for="image-picker">${ico('image')}添加图片</label>
          <input type="file" id="image-picker" class="sr-only" accept="image/png,image/jpeg,image/webp" multiple>
          ${button('截图进入缓存', 'capture', { icon: 'capture', attributes: 'id="screenshot-cache"' })}
          ${button('截图并发送', 'capture-send', { icon: 'send' })}
        </div>
        <div class="inline-controls">
          ${button('手机协作', 'phone', { icon: 'phone' })}
          <button type="submit" class="button primary" id="send-question" title="Ctrl + Enter">${ico('send')}发送问题</button>
        </div>
      </div>
    </form>`;
}
