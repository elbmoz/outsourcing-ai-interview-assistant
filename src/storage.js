'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DEFAULT_SYSTEM_PROMPTS, systemPromptFields } = require('./prompts');
const { automaticThinkingFormat } = require('./thinking');

const DEFAULT_SETTINGS = {
  model: {
    baseUrl: '', name: '', maxTokens: 2048, contextTurns: 12,
    briefThinking: false, detailThinking: false, visionThinking: false, predictionThinking: false,
    thinkingParameter: 'auto',
  },
  voice: {
    provider: 'aliyun',
    aliyunEndpoint: 'wss://dashscope.aliyuncs.com/api-ws/v1/inference',
    aliyunModel: 'fun-asr-realtime',
    language: 'zh',
    tencentAppId: '',
    tencentEngine: '16k_zh',
    microphoneId: '',
    useMic: false,
    usePlayback: false,
    pauseMs: 1200,
    playbackPauseMs: 1200,
    microphonePauseMs: 1200,
    micGateDb: -80,
  },
  appearance: { theme: 'dark', fontSize: 16, controlsOpacity: 0.9, textOpacity: 1 },
  window: { captureProtection: true, hideFromTaskbar: true, noFocusDuringSession: true, alwaysOnTop: true },
  shortcuts: {
    toggleWindow: 'Control+\\', toggleMouse: 'Control+M',
    screenshotSend: 'Control+Enter', screenshotCache: 'Control+Shift+Enter',
    moveUp: 'Control+Up', moveDown: 'Control+Down', moveLeft: 'Control+Left', moveRight: 'Control+Right',
    scrollUp: 'Control+Shift+Up', scrollDown: 'Control+Shift+Down',
    previousAnswer: 'Control+Shift+[', nextAnswer: 'Control+Shift+]',
    toggleTheme: 'Control+Shift+L', quit: 'Control+Shift+Q',
    emergencyClear: 'Control+Shift+E',
  },
  context: { profile: '', ...systemPromptFields(), knowledgePath: '' },
  practice: {
    includeImageSummary: true, detailedAnswers: true, predictNextQuestion: true, jpegQuality: 80,
    autoScreenshot: false, screenshotIntervalSec: 5, screenshotChangeThreshold: 0.015,
  },
};

const SECRET_KEYS = ['modelKey', 'aliyunKey', 'tencentSecretId', 'tencentSecretKey'];
const OPTIONS = {
  provider: ['aliyun', 'tencent'], theme: ['dark', 'light', 'system'],
  thinkingParameter: ['auto', 'omit', 'thinking', 'enable_thinking', 'reasoning_effort'],
};
const NUMBER_LIMITS = {
  maxTokens: [128, 32768],
  contextTurns: [1, 40],
  pauseMs: [300, 3000],
  playbackPauseMs: [300, 3000],
  microphonePauseMs: [300, 3000],
  micGateDb: [-80, 0],
  fontSize: [13, 24],
  jpegQuality: [40, 95],
  screenshotIntervalSec: [2, 120],
  screenshotChangeThreshold: [0.001, 1],
  controlsOpacity: [0.25, 1],
  textOpacity: [0.5, 1],
};
const FRACTIONAL_NUMBERS = new Set(['micGateDb', 'screenshotChangeThreshold', 'controlsOpacity', 'textOpacity']);
const TEXT_LIMITS = {
  baseUrl: 2048,
  name: 256,
  aliyunEndpoint: 2048,
  aliyunModel: 128,
  language: 32,
  tencentAppId: 24,
  tencentEngine: 64,
  microphoneId: 1024,
  profile: 12000,
  briefPrompt: 12000,
  detailPrompt: 12000,
  visionPrompt: 12000,
  predictionPrompt: 12000,
  knowledgePath: 32768,
  toggleWindow: 100,
  toggleMouse: 100,
  screenshotSend: 100,
  screenshotCache: 100,
  moveUp: 100,
  moveDown: 100,
  moveLeft: 100,
  moveRight: 100,
  scrollUp: 100,
  scrollDown: 100,
  previousAnswer: 100,
  nextAnswer: 100,
  toggleTheme: 100,
  quit: 100,
  emergencyClear: 100,
};
const HISTORY_NAME = /^session-([a-z0-9][a-z0-9_-]{0,127})\.json$/;
const KNOWLEDGE_HEADER_BYTES = 8192;
const KNOWLEDGE_FILE_BYTES = 512 * 1024;

function mergeSettings(base, patch) {
  const result = structuredClone(base);
  for (const [section, values] of Object.entries(result)) {
    for (const [key, current] of Object.entries(values)) {
      let value = patch?.[section]?.[key];
      if (section === 'voice' && ['playbackPauseMs', 'microphonePauseMs'].includes(key) && value === undefined) {
        value = patch?.voice?.pauseMs;
      }
      if (typeof value !== typeof current) continue;
      if (OPTIONS[key] && !OPTIONS[key].includes(value)) continue;
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) continue;
        const [min, max] = NUMBER_LIMITS[key];
        const bounded = Math.max(min, Math.min(max, value));
        values[key] = FRACTIONAL_NUMBERS.has(key) ? bounded : Math.round(bounded);
      } else if (typeof value === 'string' && TEXT_LIMITS[key]) {
        values[key] = value.slice(0, TEXT_LIMITS[key]);
      } else {
        values[key] = value;
      }
    }
  }
  return result;
}

async function writeJson(filePath, data) {
  const temp = path.join(path.dirname(filePath), '.' + randomUUID() + '.tmp');
  try {
    await fs.writeFile(temp, JSON.stringify(data, null, 2) + '\n', {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });
    await fs.rename(temp, filePath);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

async function readJson(filePath) {
  try {
    const text = await fs.readFile(filePath, 'utf8');
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function historyName(id) {
  const name = typeof id === 'string' ? 'session-' + id + '.json' : '';
  if (!HISTORY_NAME.test(name)) throw new Error('练习记录编号无效。');
  return name;
}

function toMoment(value) {
  if (typeof value === 'number') return value;
  return Date.parse(value) || 0;
}

function knowledgeMetadata(id, raw) {
  const text = raw.replace(/^\uFEFF/, '');
  const header = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  const metadata = { id, name: path.basename(id, path.extname(id)), description: '' };
  if (header) {
    for (const line of header[1].split(/\r?\n/)) {
      const field = /^(name|description)[ \t]*:[ \t]*(.*)$/.exec(line);
      if (!field) continue;
      const value = field[2].trim().replace(/^(["'])(.*)\1$/, '$2');
      if (value) metadata[field[1]] = value.slice(0, field[1] === 'name' ? 180 : 1000);
    }
  }
  return { ...metadata, content: text.slice(header?.[0].length ?? 0).trim() };
}

function knowledgeId(id) {
  return typeof id === 'string' && id.length <= 255 && /\.(md|markdown)$/i.test(id) &&
    !/[\\/:*?"<>|\x00-\x1F]/.test(id);
}

async function readKnowledgeFile(root, id, headerOnly) {
  if (!knowledgeId(id)) throw new Error('知识库文件编号无效。');
  const location = path.join(root, id);
  const resolved = await fs.realpath(location);
  if (path.relative(root, resolved) !== id) throw new Error('知识库文件应位于所选目录中。');
  const handle = await fs.open(resolved, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('所选知识库条目不是文件。');
    if (!headerOnly && info.size > KNOWLEDGE_FILE_BYTES) {
      throw new Error('知识库单个文件上限为 512 KB。');
    }
    const limit = headerOnly ? KNOWLEDGE_HEADER_BYTES : KNOWLEDGE_FILE_BYTES;
    const buffer = Buffer.alloc(Math.min(info.size, limit));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return knowledgeMetadata(id, buffer.subarray(0, bytesRead).toString('utf8'));
  } finally {
    await handle.close();
  }
}

function matchTerms(text) {
  const normalized = text.normalize('NFKC').toLowerCase();
  const words = new Set(normalized.match(/[a-z0-9][a-z0-9_+#.-]+/g) ?? []);
  for (const segment of normalized.match(/\p{Script=Han}{2,}/gu) ?? []) {
    const chars = Array.from(segment);
    for (let index = 0; index < chars.length - 1; index += 1) {
      words.add(chars[index] + chars[index + 1]);
      if (chars[index + 2]) words.add(chars[index] + chars[index + 1] + chars[index + 2]);
    }
  }
  return words;
}

function knowledgeScore(entry, terms) {
  const names = matchTerms(entry.name);
  const descriptions = matchTerms(entry.description);
  let score = 0;
  for (const term of terms) {
    if (names.has(term)) score += 4;
    if (descriptions.has(term)) score += 1;
  }
  return score;
}

function createStorage({ directory, safeStorage }) {
  const base = path.resolve(directory);
  const settingsFile = path.join(base, 'settings.json');
  const historyDirectory = path.join(base, 'history');
  let settings = structuredClone(DEFAULT_SETTINGS);
  let encrypted = {};
  let secrets = {};
  let initialized = false;
  let tail = Promise.resolve();

  function serialize(operation) {
    const next = tail.then(operation);
    tail = next.catch(() => {});
    return next;
  }

  function publicSettings() {
    return {
      settings: structuredClone(settings),
      systemPromptDefaults: { ...DEFAULT_SYSTEM_PROMPTS },
      automaticThinkingFormat: automaticThinkingFormat(settings.model),
      secretStatus: Object.fromEntries(SECRET_KEYS.map((key) => [key, Boolean(secrets[key])])),
    };
  }

  async function encrypt(value) {
    if (await safeStorage?.isAsyncEncryptionAvailable?.()) {
      return (await safeStorage.encryptStringAsync(value)).toString('base64');
    }
    if (safeStorage?.isEncryptionAvailable?.()) {
      if (safeStorage.getSelectedStorageBackend?.() !== 'basic_text') {
        return safeStorage.encryptString(value).toString('base64');
      }
    }
    throw new Error('系统加密服务不可用，凭据未保存。');
  }

  async function decrypt(value) {
    const bytes = Buffer.from(value, 'base64');
    if (await safeStorage?.isAsyncEncryptionAvailable?.()) {
      const decoded = await safeStorage.decryptStringAsync(bytes);
      return decoded.result;
    }
    if (safeStorage?.isEncryptionAvailable?.()) return safeStorage.decryptString(bytes);
    return '';
  }

  async function ensureSettings() {
    if (initialized) return;
    let file;
    try {
      file = await readJson(settingsFile);
      if (file && file.version !== 1) throw new Error('unknown format');
    } catch {
      throw new Error('本地设置无法读取，请检查练习数据目录。');
    }
    const nextEncrypted = {};
    const nextSecrets = {};
    for (const key of SECRET_KEYS) {
      const value = file?.credentials?.[key];
      if (typeof value !== 'string' || !value) continue;
      nextEncrypted[key] = value;
      try {
        const decrypted = await decrypt(value);
        if (decrypted) nextSecrets[key] = decrypted;
      } catch {
        // Retain the stored ciphertext if this Windows account cannot decrypt it.
      }
    }
    settings = mergeSettings(DEFAULT_SETTINGS, file?.settings);
    if (file?.thinkingDefaultsRevision !== 1 && settings.model.thinkingParameter === 'omit') {
      settings.model.thinkingParameter = 'auto';
    }
    const legacyPrompts = Boolean(file && file.promptFormat !== 2);
    Object.assign(settings.context, systemPromptFields(legacyPrompts ? file.settings?.context : settings.context, legacyPrompts, file?.promptDefaultsRevision !== 2));
    encrypted = nextEncrypted;
    secrets = nextSecrets;
    initialized = true;
  }

  async function writeSettings(next, credentials) {
    try {
      await fs.mkdir(base, { recursive: true });
      await writeJson(settingsFile, { version: 1, promptFormat: 2, promptDefaultsRevision: 2, thinkingDefaultsRevision: 1, settings: next, credentials });
    } catch {
      throw new Error('本地设置无法保存，请检查练习数据目录。');
    }
  }

  async function listHistoryFiles() {
    try {
      const files = await fs.readdir(historyDirectory, { withFileTypes: true });
      return files.filter((file) => file.isFile() && HISTORY_NAME.test(file.name))
        .map((file) => file.name);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async function loadHistory(ids) {
    const names = ids ? [...new Set(ids.map(historyName))] : await listHistoryFiles();
    const sessions = [];
    for (const name of names) {
      const filePath = path.join(historyDirectory, name);
      const session = await readJson(filePath);
      if (session?.id === name.match(HISTORY_NAME)?.[1]) sessions.push(session);
    }
    return sessions.sort((left, right) => toMoment(right.startedAt) - toMoment(left.startedAt));
  }

  async function currentKnowledgeRoot() {
    const directoryPath = settings.context.knowledgePath.trim();
    if (!directoryPath) return null;
    try {
      if (!path.isAbsolute(directoryPath)) throw new Error('relative path');
      const real = await fs.realpath(directoryPath);
      if (!(await fs.stat(real)).isDirectory()) throw new Error('not a directory');
      return real;
    } catch {
      throw new Error('无法打开知识库目录，请重新选择。');
    }
  }

  async function listKnowledgeIn(root) {
    const files = await fs.readdir(root, { withFileTypes: true });
    const entries = [];
    for (const file of files) {
      if (!file.isFile() || !knowledgeId(file.name)) continue;
      try {
        const { id, name, description } = await readKnowledgeFile(root, file.name, true);
        entries.push({ id, name, description });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    return entries.sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
  }

  return {
    loadSettings() {
      return serialize(async () => {
        await ensureSettings();
        return publicSettings();
      });
    },

    saveSettings({ settings: patch, secrets: secretPatch } = {}) {
      return serialize(async () => {
        await ensureSettings();
        const next = mergeSettings(settings, patch);
        Object.assign(next.context, systemPromptFields(next.context));
        const nextEncrypted = { ...encrypted };
        const nextSecrets = { ...secrets };
        for (const key of SECRET_KEYS) {
          const update = secretPatch?.[key];
          if (update === null) {
            delete nextEncrypted[key];
            delete nextSecrets[key];
          } else if (typeof update === 'string' && update.trim()) {
            const value = update.trim();
            if (value.length > 8192) throw new Error('凭据长度超过上限。');
            try {
              nextEncrypted[key] = await encrypt(value);
            } catch {
              throw new Error('系统加密服务不可用，凭据未保存。');
            }
            nextSecrets[key] = value;
          }
        }
        await writeSettings(next, nextEncrypted);
        settings = next;
        encrypted = nextEncrypted;
        secrets = nextSecrets;
        return publicSettings();
      });
    },

    getSettings() {
      return structuredClone(settings);
    },

    getSecrets() {
      return { ...secrets };
    },

    resetSettings() {
      return serialize(async () => {
        await ensureSettings();
        const next = { ...structuredClone(DEFAULT_SETTINGS), context: structuredClone(settings.context) };
        Object.assign(next.model, {
          baseUrl: settings.model.baseUrl, name: settings.model.name,
          thinkingParameter: settings.model.thinkingParameter,
        });
        for (const key of ['provider', 'aliyunEndpoint', 'aliyunModel', 'language', 'tencentAppId', 'tencentEngine']) {
          next.voice[key] = settings.voice[key];
        }
        await writeSettings(next, encrypted);
        settings = next;
        return publicSettings();
      });
    },

    clearData() {
      return serialize(async () => {
        try {
          await fs.rm(settingsFile, { force: true });
          settings = structuredClone(DEFAULT_SETTINGS);
          encrypted = {};
          secrets = {};
          initialized = true;
          for (const name of await listHistoryFiles()) {
            await fs.rm(path.join(historyDirectory, name), { force: true });
          }
        } catch {
          throw new Error('本地数据未能全部清除，请重试。');
        }
        return publicSettings();
      });
    },

    listHistory() {
      return serialize(async () => {
        try {
          return await loadHistory();
        } catch {
          throw new Error('练习历史无法读取，请检查练习数据目录。');
        }
      });
    },

    saveHistory(session) {
      return serialize(async () => {
        const name = historyName(session?.id);
        if (!Array.isArray(session.turns) || !Array.isArray(session.transcript)) {
          throw new Error('练习记录格式无效。');
        }
        try {
          await fs.mkdir(historyDirectory, { recursive: true });
          await writeJson(path.join(historyDirectory, name), session);
        } catch {
          throw new Error('练习记录无法保存，请检查练习数据目录。');
        }
        return structuredClone(session);
      });
    },

    deleteHistory(ids) {
      return serialize(async () => {
        if (!Array.isArray(ids)) throw new Error('请选择要删除的记录。');
        const names = [...new Set(ids.map(historyName))];
        let count = 0;
        for (const name of names) {
          try {
            await fs.unlink(path.join(historyDirectory, name));
            count += 1;
          } catch (error) {
            if (error.code !== 'ENOENT') throw new Error('部分练习记录未能删除，请重试。');
          }
        }
        return { count };
      });
    },

    exportHistory(ids, filePath) {
      return serialize(async () => {
        if (!Array.isArray(ids) || !ids.length) throw new Error('请选择要导出的记录。');
        if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
          throw new Error('请选择 JSON 导出位置。');
        }
        const historyFile = path.relative(historyDirectory, filePath);
        if (!path.relative(settingsFile, filePath) || HISTORY_NAME.test(historyFile.toLowerCase())) {
          throw new Error('请选择备份文件名，避免覆盖应用的数据文件。');
        }
        try {
          const sessions = await loadHistory(ids);
          await writeJson(filePath, sessions);
          return { count: sessions.length };
        } catch {
          throw new Error('练习记录无法导出，请检查保存位置。');
        }
      });
    },

    async listKnowledge() {
      const root = await currentKnowledgeRoot();
      if (!root) return [];
      try {
        return await listKnowledgeIn(root);
      } catch {
        throw new Error('知识库列表无法读取，请检查目录和文件权限。');
      }
    },

    async readKnowledge(id) {
      const root = await currentKnowledgeRoot();
      if (!root) throw new Error('请先选择知识库目录。');
      try {
        return await readKnowledgeFile(root, id, false);
      } catch (error) {
        if (!error.code) throw error;
        throw new Error('知识库文件无法读取，请刷新列表后重试。');
      }
    },

    async findKnowledge(question) {
      const root = await currentKnowledgeRoot();
      if (!root || typeof question !== 'string') return [];
      const terms = matchTerms(question.slice(0, 1600));
      if (!terms.size) return [];
      const entries = await listKnowledgeIn(root);
      const ranked = entries.map((entry) => ({ ...entry, score: knowledgeScore(entry, terms) }))
        .filter((entry) => entry.score > 0)
        .sort((left, right) => right.score - left.score)
        .slice(0, 3);
      const found = [];
      for (const { id } of ranked) {
        try {
          const entry = await readKnowledgeFile(root, id, false);
          if (entry.content) found.push({ ...entry, content: entry.content.slice(0, 5000) });
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      return found;
    },
  };
}

module.exports = { createStorage };
