import { marked } from '/marked.js';
import DOMPurify from '/purify.js';

export function html(value = '') {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function markdown(value = '') {
  return DOMPurify.sanitize(marked.parse(String(value), { breaks: true }), {
    ALLOWED_TAGS: ['p', 'br', 'em', 'strong', 's', 'ul', 'ol', 'li', 'pre', 'code', 'blockquote',
      'hr', 'h1', 'h2', 'h3', 'h4', 'table', 'thead', 'tbody', 'tr', 'td', 'th'],
    ALLOWED_ATTR: ['start'],
  });
}

export const ico = name => `<span class="icon" data-icon="${name}" aria-hidden="true"></span>`;
export const arrow = ico('arrow');

export function dateText(value, time = true) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric', day: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(date);
}

export function heading(title, description, controls = '') {
  return `<header class="page-heading"><div><h1>${html(title)}</h1><p>${html(description)}</p></div>${controls}</header>`;
}

export function button(label, action, { type = 'subtle', icon, attributes = '' } = {}) {
  return `<button type="button" class="button ${type}" data-action="${action}" ${attributes}>${icon ? ico(icon) : ''}${html(label)}</button>`;
}

export function empty(title, detail, type = 'spark') {
  return `<div class="empty"><div class="empty-symbol">${ico(type)}</div><strong>${html(title)}</strong><p>${html(detail)}</p></div>`;
}

export function errorText(error) {
  return String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

const noticeList = document.querySelector('#notices');
export function toast(message, tone = 'success') {
  const node = document.createElement('div');
  node.className = `notice ${tone}`;
  node.textContent = message;
  noticeList.append(node);
  window.setTimeout(() => node.remove(), tone === 'error' ? 6000 : 3400);
}

const modal = document.querySelector('#modal');
const modalContent = document.querySelector('#modal-content');
export function showModal(title, body, { wide = false } = {}) {
  if (modal.open) return Promise.resolve('cancel');
  modal.classList.toggle('wide', wide);
  modal.returnValue = 'cancel';
  modalContent.innerHTML = `<div class="modal-header"><h2 id="modal-title">${html(title)}</h2>
    <button aria-label="关闭对话框" class="icon-button" value="cancel">${ico('close')}</button></div>${body}`;
  modal.showModal();
  return new Promise(resolve => modal.addEventListener('close', () => resolve(modal.returnValue), { once: true }));
}

export async function confirm(title, description, label = '确认', dangerous = false) {
  const clicked = await showModal(title, `<p class="modal-description">${html(description)}</p>
    <div class="modal-actions"><button class="button subtle" value="cancel">取消</button>
    <button class="button ${dangerous ? 'danger' : 'primary'}" value="confirm">${html(label)}</button></div>`);
  return clicked === 'confirm';
}
