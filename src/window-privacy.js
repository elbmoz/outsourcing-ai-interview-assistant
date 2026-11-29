const { globalShortcut, Menu, nativeImage, Tray, screen } = require('electron');
const { productName } = require('../package.json');

function createWindowPrivacy({ window, iconPath, getSettings, notify, requestClose, onAction }) {
  let tray = null;
  let mouseThrough = false;
  let sessionActive = false;
  let inputOverride = false;
  let hideFromTaskbar = false;
  let disposed = false;
  let warnings = [];
  let bindings = {};
  let preferences;

  function status() {
    return {
      captureProtection: window.isContentProtected(),
      mouseThrough,
      sessionActive,
      inputOverride,
      focusable: window.isFocusable(),
      visible: window.isVisible() && !window.isMinimized(),
      hideFromTaskbar,
      shortcuts: Object.fromEntries(Object.entries(getSettings().shortcuts).map(([name, accelerator]) =>
        [name, { accelerator, registered: bindings[name]?.accelerator === accelerator }])),
      warnings: [...warnings],
    };
  }

  function publish() {
    if (disposed || window.isDestroyed()) return;
    const state = status();
    if (tray) {
      tray.setToolTip(productName + (mouseThrough ? ' · 鼠标穿透已开启' : ''));
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: '显示窗口并允许操作', click: () => showInteractive() },
        { label: '隐藏窗口', click: () => hide() },
        { type: 'separator' },
        {
          label: '鼠标穿透', type: 'checkbox', checked: mouseThrough,
          enabled: Boolean(bindings.toggleMouse || tray), click: () => toggleMouse(),
        },
        {
          label: '允许输入', type: 'checkbox', checked: window.isFocusable(),
          enabled: sessionActive && preferences.noFocusDuringSession, click: () => toggleInput(),
        },
        { type: 'separator' },
        { label: '退出' + productName, click: requestClose },
      ]));
    }
    notify(state);
  }

  function applyWindow() {
    const wasVisible = window.isVisible() && !window.isMinimized();
    const recovery = Boolean(tray || bindings.toggleWindow);
    window.setContentProtection(preferences.captureProtection);
    const focusable = !sessionActive || !preferences.noFocusDuringSession || inputOverride;
    if (window.isFocusable() !== focusable) window.setFocusable(focusable);
    hideFromTaskbar = preferences.hideFromTaskbar && recovery;
    window.setSkipTaskbar(hideFromTaskbar);
    window.setAlwaysOnTop(preferences.alwaysOnTop);
    window.setIgnoreMouseEvents(mouseThrough, { forward: true });
    // A native style change can alter visibility or stacking on Windows.
    // Preserve the local window without activating it or reopening a hidden one.
    if (wasVisible) {
      if (!window.isVisible()) window.showInactive();
      if (preferences.alwaysOnTop) window.moveTop();
    }
    publish();
  }

  function showInteractive() {
    if (disposed) return;
    mouseThrough = false;
    inputOverride = true;
    applyWindow();
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    publish();
  }

  function hide() {
    if (!tray && !bindings.toggleWindow) {
      window.minimize();
      return;
    }
    window.hide();
    publish();
  }

  function toggleVisibility() {
    if (window.isVisible() && !window.isMinimized()) {
      hide();
      return;
    }
    if (window.isMinimized()) window.restore();
    if (window.isFocusable()) window.show();
    else window.showInactive();
    if (preferences.alwaysOnTop) window.moveTop();
    publish();
  }

  function toggleMouse() {
    if (!mouseThrough && !tray && !bindings.toggleMouse) {
      throw new Error('鼠标穿透需要可用的托盘或快捷键，以便恢复操作。');
    }
    mouseThrough = !mouseThrough;
    window.setIgnoreMouseEvents(mouseThrough, { forward: true });
    publish();
    return status();
  }

  function toggleInput() {
    inputOverride = !window.isFocusable();
    applyWindow();
    if (window.isFocusable()) window.focus();
    return status();
  }

  function move(dx, dy) {
    const bounds = window.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const x = Math.max(area.x, Math.min(area.x + Math.max(0, area.width - bounds.width), bounds.x + dx));
    const y = Math.max(area.y, Math.min(area.y + Math.max(0, area.height - bounds.height), bounds.y + dy));
    window.setPosition(x, y);
  }

  function registerShortcuts(next) {
    for (const [name, binding] of Object.entries(bindings)) {
      if (binding.accelerator !== next[name]) {
        globalShortcut.unregister(binding.accelerator);
        delete bindings[name];
      }
    }
    const actions = {
      toggleWindow: toggleVisibility, toggleMouse, quit: requestClose,
      moveUp: () => move(0, -24), moveDown: () => move(0, 24),
      moveLeft: () => move(-24, 0), moveRight: () => move(24, 0),
      screenshotSend: () => onAction('screenshotSend'), screenshotCache: () => onAction('screenshotCache'),
      scrollUp: () => onAction('scrollUp'), scrollDown: () => onAction('scrollDown'),
      previousAnswer: () => onAction('previousAnswer'), nextAnswer: () => onAction('nextAnswer'),
      toggleTheme: () => onAction('toggleTheme'),
      emergencyClear: () => { hide(); onAction('emergencyClear'); },
    };
    for (const [name, accelerator] of Object.entries(next)) {
      if (!accelerator.trim()) continue;
      if (bindings[name]?.accelerator === accelerator) continue;
      let registered = false;
      try { registered = globalShortcut.register(accelerator, actions[name]); } catch {}
      if (registered) bindings[name] = { accelerator };
      else warnings.push(`快捷键 ${accelerator} 注册失败，请更换组合或通过系统托盘恢复操作。`);
    }
  }

  function apply() {
    warnings = [];
    const settings = getSettings();
    preferences = settings.window;
    registerShortcuts(settings.shortcuts);
    if (!tray) warnings.push('系统托盘不可用。');
    if (!tray && !bindings.toggleWindow) {
      mouseThrough = false;
      inputOverride = true;
      warnings.push('恢复入口不可用，窗口将保留任务栏入口。');
    }
    applyWindow();
    return status();
  }

  try {
    const icon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
    if (!icon.isEmpty()) {
      tray = new Tray(icon);
      tray.on('click', showInteractive);
    }
  } catch {
    tray?.destroy();
    tray = null;
  }

  window.on('show', publish);
  window.on('hide', publish);
  window.on('minimize', publish);
  window.on('restore', publish);
  apply();

  return {
    apply, status, hide, toggleMouse, toggleInput, showInteractive,
    setSession(active) {
      if (typeof active !== 'boolean') throw new Error('会话窗口状态无效。');
      if (active !== sessionActive) {
        sessionActive = active;
        inputOverride = false;
        mouseThrough = false;
        applyWindow();
      }
      return status();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const { accelerator } of Object.values(bindings)) globalShortcut.unregister(accelerator);
      bindings = {};
      tray?.destroy();
      tray = null;
    },
  };
}

module.exports = { createWindowPrivacy };
