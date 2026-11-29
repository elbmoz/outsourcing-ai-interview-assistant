const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { EventEmitter } = require('node:events');

function fixture() {
  const settings = { window: { captureProtection: true, hideFromTaskbar: true, alwaysOnTop: true, noFocusDuringSession: true }, shortcuts: { toggleWindow: 'Control+\\' } };
  const window = Object.assign(new EventEmitter(), {
    visible: true, focusable: true, protected: true, raises: 0, focused: 0, protectionWrites: 0,
    isDestroyed: () => false, isVisible() { return this.visible; }, isMinimized: () => false,
    isContentProtected() { return this.protected; }, isFocusable() { return this.focusable; },
    setContentProtection(value) { this.protected = value; this.protectionWrites++; },
    setFocusable(value) { this.focusable = value; this.visible = false; },
    setSkipTaskbar() {}, setAlwaysOnTop() {}, setIgnoreMouseEvents() {},
    showInactive() { this.visible = true; }, moveTop() { this.raises++; },
    show() { this.visible = true; }, focus() { this.focused++; }, hide() { this.visible = false; },
  });
  class Tray extends EventEmitter { setToolTip() {} setContextMenu() {} destroy() {} }
  const electron = { Tray, Menu: { buildFromTemplate: rows => rows }, nativeImage: { createFromPath: () => ({ resize: () => ({ isEmpty: () => false }) }) }, globalShortcut: { register: () => true, unregister() {} } };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/window-privacy.js'), 'utf8'), { module, require: name => name === 'electron' ? electron : { productName: 'Test' } });
  const privacy = module.exports.createWindowPrivacy({ window, iconPath: '', getSettings: () => settings, notify() {}, requestClose() {}, onAction() {} });
  return { window, settings, privacy };
}

test('a native focus-style visibility loss is repaired without activation and keeps capture protection enabled', () => {
  const { window, privacy } = fixture();
  privacy.setSession(true);
  assert.equal(window.visible, true);
  assert.equal(window.focusable, false);
  assert.equal(window.protected, true);
  assert.equal(window.focused, 0);
  assert.ok(window.raises > 0);
  privacy.setSession(false);
  assert.equal(window.visible, true);
  assert.equal(window.focusable, true);
  privacy.dispose();
});

test('an explicitly hidden window is not reopened by a session or settings update', () => {
  const { window, privacy } = fixture();
  privacy.hide();
  privacy.setSession(true);
  privacy.apply();
  assert.equal(window.visible, false);
  privacy.dispose();
});

test('shared-screen compatibility keeps the local window interactive and protected', () => {
  const { window, settings, privacy } = fixture();
  settings.window.noFocusDuringSession = false;
  privacy.setSession(true);
  assert.equal(window.visible, true);
  assert.equal(window.focusable, true);
  assert.equal(window.protected, true);
  privacy.dispose();
});
