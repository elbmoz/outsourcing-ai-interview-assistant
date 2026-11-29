'use strict';

function automaticThinkingFormat(model) {
  try {
    return new URL(model.baseUrl).hostname === 'api.deepseek.com' ? 'thinking' : 'omit';
  } catch {
    return 'omit';
  }
}

function thinkingParameters(model, kind) {
  const selected = model.thinkingParameter || 'auto';
  const format = selected === 'auto' ? automaticThinkingFormat(model) : selected;
  // Connection tests also disable thinking, independently of the brief-answer switch.
  const enabled = Boolean(kind) && model[kind + 'Thinking'] === true;
  switch (format) {
    case 'omit': return {};
    case 'thinking': return { thinking: { type: enabled ? 'enabled' : 'disabled' } };
    case 'enable_thinking': return { enable_thinking: enabled };
    case 'reasoning_effort': return { reasoning_effort: enabled ? 'high' : 'none' };
    default: throw new Error('思考参数格式无效，请检查模型设置。');
  }
}

module.exports = { automaticThinkingFormat, thinkingParameters };
