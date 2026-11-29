"use strict";

const { createHmac, randomInt, randomUUID } = require("node:crypto");
const WebSocket = require("ws");

const SAMPLE_RATE = 16000;
const SOCKET_START_MS = 12000;
const SOCKET_FINISH_MS = 2200;
const DEFAULT_ALIYUN = "wss://dashscope.aliyuncs.com/api-ws/v1/inference";
const TENCENT_HOST = "asr.cloud.tencent.com";
const TENCENT_SPEAKERS = "16k_zh_en_speaker_2.0";
const MAX_PCM_BYTES = SAMPLE_RATE * 2;
const TENCENT_VAD_ENGINES = new Set([
  "16k_zh", "16k_zh_en", "16k_en", "16k_en_large"
]);

class ConfigurationError extends Error {}

function boundedNumber(value, fallback, lower, upper) {
  return Number.isFinite(value) ? Math.max(lower, Math.min(upper, Math.round(value))) : fallback;
}

function aliyunEndpoint(value) {
  let url;
  try {
    url = new URL(value || DEFAULT_ALIYUN);
  } catch {
    throw new ConfigurationError("请输入有效的百炼 WSS 地址。");
  }
  const officialHost = ["dashscope.aliyuncs.com", "dashscope-intl.aliyuncs.com"].includes(url.hostname);
  const workspaceHost = /^[a-z0-9][a-z0-9-]*\.(cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com$/.test(url.hostname);
  if (url.protocol !== "wss:" || (!officialHost && !workspaceHost) || url.port ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/api-ws/v1/inference") {
    throw new ConfigurationError("请使用百炼官方或工作空间专属的 Fun-ASR WebSocket 地址。");
  }
  return url.href;
}

function aliyunProtocol(settings, secrets) {
  const key = secrets.aliyunKey;
  if (typeof key !== "string" || !/^[!-~]{1,512}$/.test(key)) {
    throw new ConfigurationError("请在服务配置中保存百炼 API Key。");
  }
  const model = settings.aliyunModel?.trim() || "fun-asr-realtime";
  if (model.includes("-8k-")) {
    throw new ConfigurationError("请选择支持 16 kHz 音频的 Fun-ASR 实时模型。");
  }

  const taskId = randomUUID();
  const header = (action) => ({ action, task_id: taskId, streaming: "duplex" });
  const parameters = {
    format: "pcm",
    sample_rate: SAMPLE_RATE,
    max_sentence_silence: boundedNumber(settings.pauseMs, 1200, 200, 6000),
    heartbeat: true
  };
  const language = settings.language === "yue" ? "zh" : settings.language;
  if (/^[a-z]{2}$/.test(language)) {
    parameters.language_hints = [language];
  }

  return {
    label: "百炼",
    url: aliyunEndpoint(settings.aliyunEndpoint),
    headers: { Authorization: `Bearer ${key}` },
    begin: JSON.stringify({
      header: header("run-task"),
      payload: {
        task_group: "audio",
        task: "asr",
        function: "recognition",
        model,
        parameters,
        input: {}
      }
    }),
    finish: JSON.stringify({ header: header("finish-task"), payload: { input: {} } }),
    minimumChunk: 0,
    decode(message) {
      const event = message.header?.event;
      switch (event) {
        case "task-started":
          return { ready: true };
        case "task-finished":
          return { done: true };
        case "task-failed":
          return { error: "百炼识别任务失败。请核对实时模型、服务区域和账户状态。" };
        case "result-generated": {
          const sentence = message.payload?.output?.sentence;
          if (!sentence || sentence.heartbeat) return {};
          return { segments: [{
            id: sentence.sentence_id,
            text: sentence.text,
            final: sentence.sentence_end === true
          }] };
        }
        default:
          return {};
      }
    }
  };
}

function tencentError(code) {
  const reasons = {
    4001: "参数或模型不可用。",
    4002: "鉴权失败。请核对密钥和电脑时间。",
    4003: "AppID 尚未开通对应语音服务。",
    4004: "资源包已耗尽。",
    4005: "账户余额不足。",
    4006: "并发连接达到上限。",
    4007: "服务无法解码音频。",
    4008: "等待音频超时。请确认输入设备可用。",
    6001: "当前网络区域无法访问该站点的服务。"
  };
  return `腾讯云识别失败（${code}）。${reasons[code] || "请检查服务状态后重试。"}`;
}

function tencentProtocol(settings, secrets, diarization) {
  const appId = settings.tencentAppId || "";
  const secretId = secrets.tencentSecretId || "";
  const secretKey = secrets.tencentSecretKey || "";
  if (!/^\d{5,24}$/.test(appId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(secretId) ||
      !/^[!-~]{1,512}$/.test(secretKey)) {
    throw new ConfigurationError("请在服务配置中保存腾讯云 AppID、SecretId 和 SecretKey。");
  }

  const engine = diarization ? TENCENT_SPEAKERS : settings.tencentEngine?.trim() || "16k_zh";
  if (!/^16k_[a-zA-Z0-9_.-]{1,80}$/.test(engine)) {
    throw new ConfigurationError("请选择支持 16 kHz 音频的腾讯云实时识别引擎。");
  }
  const sentenceMode = diarization || engine.endsWith("_2.0");
  const timestamp = Math.floor(Date.now() / 1000);
  const voiceId = randomUUID();
  const query = {
    engine_model_type: engine,
    expired: timestamp + 600,
    needvad: 1,
    nonce: randomInt(1, 1000000000),
    secretid: secretId,
    timestamp,
    voice_format: 1,
    voice_id: voiceId
  };
  if (TENCENT_VAD_ENGINES.has(engine)) {
    query.vad_silence_time = boundedNumber(settings.pauseMs, 1000, 500, 2000);
  }
  if (sentenceMode) query.result_mod = 1;
  if (diarization) query.speaker_diarization = 1;

  const params = Object.keys(query).sort().map((name) => `${name}=${query[name]}`).join("&");
  const signed = `${TENCENT_HOST}/asr/v2/${appId}?${params}`;
  const signature = createHmac("sha1", secretKey).update(signed).digest("base64");

  return {
    label: "腾讯云",
    url: `wss://${signed}&signature=${encodeURIComponent(signature)}`,
    finish: JSON.stringify({ type: "end" }),
    minimumChunk: sentenceMode ? 0 : 6400,
    decode(message) {
      const code = message.code;
      if (!Number.isInteger(code)) return {};
      if (code !== 0) return { error: tencentError(code) };
      if (message.final === 1) return { done: true };
      const packet = message.sentences;
      const sentences = packet?.sentence_list || (packet?.sentence ? [packet] : []);
      if (Array.isArray(sentences) && sentences.length > 0) {
        return { segments: sentences.filter(Boolean).map((sentence) => ({
          id: sentence.sentence_id,
          text: sentence.sentence,
          final: sentence.sentence_type === 1,
          speakerId: Number.isInteger(sentence.speaker_id) ? sentence.speaker_id : -1
        })) };
      }
      const result = message.result;
      if (result) {
        return { segments: [{
          id: result.index,
          text: result.voice_text_str,
          final: result.slice_type === 2
        }] };
      }
      return { ready: message.voice_id === voiceId && !message.message_id };
    }
  };
}

function connectionError(label, status) {
  if (status === 401 || status === 403) {
    return `${label}拒绝了连接。请核对密钥与服务权限。`;
  }
  return `${label}连接失败。请检查网络与服务配置。`;
}

function pcmBuffer(value) {
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

function createVoiceService({
  getSettings,
  getSecrets,
  emit,
  connect = (url, opts) => new WebSocket(url, opts)
}) {
  const channels = new Map();
  let shuttingDown = false;

  function notify(session, type, detail = {}) {
    emit({ channel: session.channel, type, ...detail });
  }

  function dispose(session, message) {
    if (session.phase === "closed") return;
    if (session.phase === "connecting") {
      session.ready.reject(new Error(message || "语音连接已取消。"));
    }
    session.phase = "closed";
    channels.delete(session.channel);
    clearTimeout(session.timer);
    session.pendingPcm = null;
    session.socket?.terminate();
    session.closed.resolve();
    if (message) notify(session, "error", { message });
    notify(session, "closed");
  }

  function reportSegments(session, segments = []) {
    for (const segment of segments) {
      if (Number.isSafeInteger(segment.id) && segment.id <= session.lastFinalId) continue;
      if (segment.final && Number.isSafeInteger(segment.id)) session.lastFinalId = segment.id;
      const value = typeof segment.text === "string" ? segment.text.trim() : "";
      if (value || segment.final) {
        const detail = { text: value };
        if (Number.isInteger(segment.speakerId)) detail.speakerId = segment.speakerId;
        notify(session, segment.final ? "final" : "partial", detail);
      }
    }
  }

  function receive(session, raw) {
    if (session.phase === "closed") return;
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      dispose(session, "语音服务返回了无法识别的数据。");
      return;
    }
    if (!message || typeof message !== "object") return;
    const update = session.protocol.decode(message);
    if (update.error) {
      dispose(session, update.error);
      return;
    }
    if (update.ready && session.phase === "connecting") {
      clearTimeout(session.timer);
      session.phase = "ready";
      session.ready.resolve({ channel: session.channel });
      notify(session, "ready");
    }
    if (session.phase !== "connecting") reportSegments(session, update.segments);
    if (update.done) dispose(session);
  }

  function send(session, data, binary) {
    if (session.socket?.readyState !== WebSocket.OPEN) {
      dispose(session, "语音连接已中断。");
      return false;
    }
    if (session.socket.bufferedAmount > MAX_PCM_BYTES * 2) {
      dispose(session, "网络延迟过高，语音连接已停止。");
      return false;
    }
    try {
      session.socket.send(data, { binary }, (error) => {
        if (error) dispose(session, "语音数据发送失败，请重新连接。");
      });
      return true;
    } catch {
      dispose(session, "语音数据发送失败，请重新连接。");
      return false;
    }
  }

  async function prepare(session, provider, diarization, inputType) {
    const [allSettings, secrets] = await Promise.all([getSettings(), getSecrets()]);
    if (session.phase === "closed") return;
    const voiceSettings = allSettings?.voice || {};
    const splitPause = inputType === "playback" ? voiceSettings.playbackPauseMs : voiceSettings.microphonePauseMs;
    const settings = {
      ...voiceSettings,
      pauseMs: Number.isFinite(splitPause) ? splitPause : voiceSettings.pauseMs,
    };
    const chosen = provider ?? settings.provider ?? "aliyun";
    if (!["tencent", "aliyun"].includes(chosen)) {
      throw new ConfigurationError("请选择可用的语音识别服务。");
    }
    if (diarization && chosen !== "tencent") {
      throw new ConfigurationError("多人转录需要已开通说话人分离的腾讯云服务。");
    }
    const credentials = secrets || {};
    const protocol = chosen === "tencent"
      ? tencentProtocol(settings, credentials, diarization === true)
      : aliyunProtocol(settings, credentials);
    session.protocol = protocol;
    const socket = connect(protocol.url, {
      headers: protocol.headers,
      handshakeTimeout: SOCKET_START_MS - 2000,
      followRedirects: false,
      perMessageDeflate: false,
      maxPayload: 1024 * 1024
    });
    session.socket = socket;
    socket.on("open", () => {
      if (protocol.begin && session.phase === "connecting") send(session, protocol.begin, false);
    });
    socket.on("message", (data, binary) => {
      if (!binary) receive(session, data);
    });
    socket.on("error", () => dispose(session, connectionError(protocol.label)));
    socket.on("unexpected-response", (_, response) => {
      const status = response.statusCode;
      response.destroy();
      dispose(session, connectionError(protocol.label, status));
    });
    socket.on("close", () => {
      dispose(session, session.phase === "stopping" ? undefined : "语音连接已中断。");
    });
  }

  async function start({ channel, provider, diarization, role = "test", inputType = role === "question" ? "playback" : "microphone" } = {}) {
    if (typeof channel !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(channel)) {
      throw new Error("语音通道名称无效。");
    }
    if (!["question", "candidate", "speaker", "test"].includes(role)) {
      throw new Error("语音通道角色无效。");
    }
    if (!["playback", "microphone"].includes(inputType)) throw new Error("音频输入类型无效。");
    const previous = channels.get(channel);
    if (previous?.phase === "stopping") await previous.closed.promise;
    if (shuttingDown) throw new Error("语音服务已关闭。");
    if (channels.has(channel)) throw new Error("该语音通道正在连接或转录。");

    const session = {
      channel,
      phase: "connecting",
      socket: null,
      pendingPcm: null,
      lastFinalId: -1,
      ready: Promise.withResolvers(),
      closed: Promise.withResolvers()
    };
    channels.set(channel, session);
    session.timer = setTimeout(() => dispose(session, "语音服务连接超时。"), SOCKET_START_MS);
    void prepare(session, provider, diarization, inputType).catch((error) => {
      const message = error instanceof ConfigurationError
        ? error.message
        : "无法启动语音服务。请检查服务配置后重试。";
      dispose(session, message);
    });
    return session.ready.promise;
  }

  function push(channel, data) {
    const session = channels.get(channel);
    if (session?.phase !== "ready") return false;
    const bytes = pcmBuffer(data);
    if (!bytes || !bytes.length || bytes.length > MAX_PCM_BYTES || bytes.length % 2) return false;

    const chunk = session.pendingPcm ? Buffer.concat([session.pendingPcm, bytes]) : bytes;
    if (chunk.length < session.protocol.minimumChunk) {
      session.pendingPcm = chunk;
      return true;
    }
    session.pendingPcm = null;
    return send(session, chunk, true);
  }

  function stop(channel) {
    const session = channels.get(channel);
    if (!session) return Promise.resolve();
    if (session.phase === "connecting") {
      dispose(session);
    } else if (session.phase === "ready") {
      session.phase = "stopping";
      session.timer = setTimeout(() => dispose(session), SOCKET_FINISH_MS);
      if (session.pendingPcm && !send(session, session.pendingPcm, true)) return session.closed.promise;
      session.pendingPcm = null;
      send(session, session.protocol.finish, false);
    }
    return session.closed.promise;
  }

  function close() {
    shuttingDown = true;
    for (const session of channels.values()) dispose(session);
  }

  return { start, push, stop, close };
}

module.exports = { createVoiceService };
