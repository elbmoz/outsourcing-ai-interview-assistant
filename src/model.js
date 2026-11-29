'use strict';

const MAX_RESPONSE_CHARS = 500000;
const MAX_EVENT_CHARS = 1024 * 1024;
const MAX_IMAGE_CHARS = 8 * 1024 * 1024;
const MAX_IMAGES = 8;
const MAX_REQUEST_IMAGE_CHARS = 24 * 1024 * 1024;

const { DEFAULT_SYSTEM_PROMPTS: PROMPTS } = require('./prompts');

class ModelError extends Error {}

function endpointFor(baseUrl) {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
    throw new ModelError('请在「API 配置 → 对话模型」填写「API 基础地址」。输入框中的示例地址不会自动保存。');
  }
  let url;
  try {
    url = new URL(baseUrl.trim());
  } catch {
    throw new ModelError('「API 基础地址」格式无效，请填写完整地址，例如 https://api.deepseek.com。');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.username || url.password || url.search || url.hash) {
    throw new ModelError('请输入 HTTPS 地址，或使用 localhost 的 HTTP 地址。地址中请勿包含凭据、查询参数或片段。');
  }
  const pathname = url.pathname.replace(/\/+$/, '');
  if (!pathname.endsWith('/chat/completions')) {
    const prefix = url.hostname === 'api.openai.com' && !pathname ? '/v1' : pathname;
    url.pathname = prefix + '/chat/completions';
  }
  return url;
}

function thinkingParameters(model, kind) {
  if (!kind || !model.thinkingParameter || model.thinkingParameter === 'omit') return {};
  const enabled = model[kind + 'Thinking'] === true;
  switch (model.thinkingParameter) {
    case 'thinking': return { thinking: { type: enabled ? 'enabled' : 'disabled' } };
    case 'enable_thinking': return { enable_thinking: enabled };
    case 'reasoning_effort': return { reasoning_effort: enabled ? 'high' : 'none' };
    default: throw new ModelError('思考参数格式无效，请检查模型设置。');
  }
}

function modelConfiguration(settings, secrets, kind) {
  const model = settings?.model?.name?.trim();
  if (!model) throw new ModelError('请在「API 配置 → 对话模型」填写「模型」名称。API 密钥与模型名称需要分别填写。');
  return {
    url: endpointFor(settings.model.baseUrl),
    model,
    key: secrets?.modelKey,
    maxTokens: kind === 'prediction' ? Math.min(settings.model.maxTokens, 512) : settings.model.maxTokens,
    thinking: thinkingParameters(settings.model, kind),
  };
}

function historyMessages(context, turns) {
  if (!Array.isArray(context) || !turns) return [];
  return context.filter((entry) => (entry?.role === 'user' || entry?.role === 'assistant') &&
    typeof entry.content === 'string' && entry.content.trim())
    .slice(-(turns * 2))
    .map((entry) => ({ role: entry.role, content: entry.content.slice(0, 6000) }));
}

function requestImages(images) {
  if (!Array.isArray(images) || images.length === 0) {
    throw new ModelError('请添加至少一张练习图片。');
  }
  if (images.length > MAX_IMAGES) throw new ModelError('一次最多发送 8 张练习图片。');
  let totalChars = 0;
  const parts = images.map((image) => {
    if (typeof image !== 'string' || image.length > MAX_IMAGE_CHARS ||
        !/^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) {
      throw new ModelError('练习图片格式无效或单张图片过大。请选择 JPEG、PNG、WebP 或 GIF。');
    }
    totalChars += image.length;
    return { type: 'image_url', image_url: { url: image } };
  });
  if (totalChars > MAX_REQUEST_IMAGE_CHARS) throw new ModelError('练习图片总大小超过上限，请减少图片张数或降低画质。');
  return parts;
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((part) => typeof part?.text === 'string').map((part) => part.text).join('');
}

function jsonPayload(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new ModelError('模型服务返回了无法读取的响应。');
  }
}

function responseChoice(payload) {
  if (payload?.error) throw new ModelError('模型返回了错误。请检查模型设置或更换模型后重试。');
  return payload?.choices?.[0];
}

async function readJsonResponse(body) {
  if (!body) throw new ModelError('模型服务返回了空响应。');
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of body) {
    text += decoder.decode(chunk, { stream: true });
    if (text.length > MAX_EVENT_CHARS) throw new ModelError('模型响应超过处理上限。');
  }
  return jsonPayload(text + decoder.decode());
}

async function readModelStream(body, onText) {
  if (!body) throw new ModelError('模型服务返回了空响应。');
  const decoder = new TextDecoder();
  let pending = '';
  let dataLines = [];
  let dataChars = 0;
  let doneSignal = false;
  let finishReason = false;

  function receiveLine(line) {
    if (line.startsWith('data:')) {
      const data = line.slice(5).replace(/^ /, '');
      dataChars += data.length + 1;
      if (dataChars > MAX_EVENT_CHARS) throw new ModelError('模型响应超过处理上限。');
      dataLines.push(data);
      return;
    }
    if (line || dataLines.length === 0) return;
    const payload = dataLines.join('\n');
    dataLines = [];
    dataChars = 0;
    if (!payload.trim()) return;
    if (payload.trim() === '[DONE]') {
      doneSignal = true;
      return;
    }
    const choice = responseChoice(jsonPayload(payload));
    if (choice?.finish_reason) finishReason = true;
    const delta = choice?.delta;
    const text = contentText(delta?.content) || contentText(delta?.refusal);
    if (text) onText(text);
  }

  function receiveLines(finalChunk) {
    let delimiter;
    while (!doneSignal && (delimiter = /[\r\n]/.exec(pending))) {
      const index = delimiter.index;
      const hasCarriageReturn = pending[index] === '\r';
      if (!finalChunk && hasCarriageReturn && index === pending.length - 1) break;
      const length = hasCarriageReturn && pending[index + 1] === '\n' ? 2 : 1;
      receiveLine(pending.slice(0, index));
      pending = pending.slice(index + length);
    }
  }

  for await (const chunk of body) {
    pending += decoder.decode(chunk, { stream: true });
    receiveLines(false);
    if (doneSignal) return;
    if (pending.length > MAX_EVENT_CHARS) throw new ModelError('模型响应超过处理上限。');
  }
  pending += decoder.decode();
  receiveLines(true);
  if (!doneSignal && pending) receiveLine(pending);
  if (!doneSignal) receiveLine('');
  if (!doneSignal && !finishReason) throw new ModelError('模型响应提前结束，请重试。');
}

async function readModelResponse(response, onText) {
  if (response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
    await readModelStream(response.body, onText);
    return;
  }
  const choice = responseChoice(await readJsonResponse(response.body));
  const text = contentText(choice?.message?.content) || contentText(choice?.message?.refusal);
  if (text) onText(text);
}

function httpError(status) {
  if (status === 401 || status === 403) return '模型鉴权失败，请核对 API Key 和模型访问权限。';
  if (status === 402 || status === 429) return '模型额度不足或请求过于频繁，请检查服务用量。';
  if (status === 404) return '找不到模型或接口，请核对模型名称和 API 地址。';
  if (status === 400 || status === 413 || status === 422) {
    return '模型拒绝了请求，请核对模型参数和图片支持情况。';
  }
  return '模型服务返回 HTTP ' + status + '。';
}

async function callModel(configuration, messages, { stream, signal, maxTokens }) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: stream ? 'text/event-stream, application/json' : 'application/json',
  };
  if (configuration.key) headers.Authorization = 'Bearer ' + configuration.key;
  const tokenField = configuration.url.hostname === 'api.openai.com'
    ? 'max_completion_tokens'
    : 'max_tokens';
  const response = await fetch(configuration.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: configuration.model,
      messages,
      stream,
      [tokenField]: maxTokens,
      ...configuration.thinking,
    }),
    redirect: 'error',
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new ModelError(httpError(response.status));
  }
  return response;
}

function publicError(error, signal) {
  if (error instanceof ModelError) return error.message;
  if (signal.aborted && signal.reason?.name === 'TimeoutError') return '等待模型响应超时，请重试。';
  return '无法连接模型服务，请检查网络、API 地址和服务状态。';
}

async function buildMessages(request, settings, findKnowledge) {
  const { kind, question, context, images } = request;
  const custom = settings.context[kind + 'Prompt']?.trim();
  const profile = settings.context.profile?.trim();
  const instruction = [custom || PROMPTS[kind]];
  if (kind === 'prediction') {
    instruction.push('简短回答风格参考（仍需执行预测下一问的任务）：\n' + (settings.context.briefPrompt?.trim() || PROMPTS.brief));
  }
  if (profile) instruction.push('用户提供的练习背景：\n' + profile);
  if (kind === 'detail' && findKnowledge) {
    let entries;
    try {
      entries = await findKnowledge(question);
    } catch {
      throw new ModelError('知识库读取失败，请检查知识库目录后重试。');
    }
    if (entries.length) {
      const references = entries.map((entry) => '【' + entry.name + '】\n' + entry.content);
      instruction.push('以下知识库摘录是供参考的资料。将它们作为事实背景使用。\n' + references.join('\n\n'));
    }
  }
  const content = kind === 'vision' ? [{ type: 'text', text: question }, ...images]
    : kind === 'prediction' ? '最近面试官问题（由早到晚）：\n' +
      (request.interviewerQuestions.length ? request.interviewerQuestions : [question]).map((text, index) => (index + 1) + '. ' + text).join('\n') +
      '\n\n请预测下一问并给出建议简答。'
    : question;
  return [
    { role: 'system', content: instruction.join('\n\n') },
    ...historyMessages(context, settings.model.contextTurns),
    { role: 'user', content },
  ];
}

function createModelService({ getSettings, getSecrets, findKnowledge, emit }) {
  const jobs = new Map();

  async function run(request, configuration, settings, controller) {
    const { id } = request;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(request.kind === 'prediction' ? 45000 : 180000)]);
    function send(payload) {
      if (jobs.get(id) === controller) emit({ id, ...payload });
    }
    let outputChars = 0;
    function onText(text) {
      outputChars += text.length;
      if (outputChars > MAX_RESPONSE_CHARS) throw new ModelError('模型回答超过处理上限。');
      send({ delta: text });
    }

    try {
      const messages = await buildMessages(request, settings, findKnowledge);
      signal.throwIfAborted();
      const response = await callModel(configuration, messages, {
        stream: true,
        signal,
        maxTokens: configuration.maxTokens,
      });
      await readModelResponse(response, onText);
      if (!outputChars) throw new ModelError('模型没有返回回答，请检查模型或提高回答长度上限。');
      send({ done: true });
    } catch (error) {
      if (!controller.signal.aborted) send({ error: publicError(error, signal) });
    } finally {
      if (jobs.get(id) === controller) jobs.delete(id);
    }
  }

  return {
    start({ id, question, kind, context, images, interviewerQuestions } = {}) {
      if (typeof id !== 'string' || !id || id.length > 128 ||
          typeof kind !== 'string' || !Object.hasOwn(PROMPTS, kind)) {
        throw new ModelError('模型请求格式无效。');
      }
      if (jobs.has(id)) throw new ModelError('这条请求正在生成回答。');
      if (jobs.size >= 12) throw new ModelError('正在生成的回答过多，请等待片刻。');
      const text = typeof question === 'string' ? question.trim().slice(0, 18000) : '';
      if (!text && kind !== 'vision') throw new ModelError('请先输入题目。');
      const imageParts = kind === 'vision' ? requestImages(images) : [];
      const settings = getSettings();
      const configuration = modelConfiguration(settings, getSecrets(), kind);
      const controller = new AbortController();
      jobs.set(id, controller);
      void run({
        id,
        question: text || '请解读这些练习图片。',
        kind,
        context,
        images: imageParts,
        interviewerQuestions: kind === 'prediction' && Array.isArray(interviewerQuestions)
          ? interviewerQuestions.filter(text => typeof text === 'string' && text.trim()).slice(-Math.min(8, settings.model.contextTurns || 8)).map(text => text.trim().slice(0, 2000)) : [],
      }, configuration, settings, controller).catch(() => {
        // The renderer can disconnect while the last model event is being delivered.
      });
      return { id };
    },

    cancel(id) {
      const controller = jobs.get(id);
      if (!controller) return false;
      jobs.delete(id);
      controller.abort();
      return true;
    },

    close() {
      const controllers = [...jobs.values()];
      jobs.clear();
      for (const controller of controllers) controller.abort();
    },

    async test() {
      const configuration = modelConfiguration(getSettings(), getSecrets());
      const signal = AbortSignal.timeout(30000);
      try {
        const response = await callModel(configuration, [{ role: 'user', content: '请只回复 OK。' }], {
          stream: false,
          signal,
          maxTokens: 256,
        });
        let answered = false;
        await readModelResponse(response, (text) => { answered ||= Boolean(text.trim()); });
        if (!answered) throw new ModelError('模型已连接，但未返回文本。');
        return { ok: true };
      } catch (error) {
        throw new ModelError(publicError(error, signal));
      }
    },
  };
}

module.exports = { createModelService };
