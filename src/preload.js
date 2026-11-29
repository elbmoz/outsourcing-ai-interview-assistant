const { contextBridge, ipcRenderer } = require('electron');

const invoke = channel => (...args) => ipcRenderer.invoke(channel, ...args);
const subscribe = channel => callback => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('practice', {
  window: {
    minimize: invoke('window:minimize'), close: invoke('window:close'),
    show: invoke('window:show'),
    status: invoke('window:status'), session: invoke('window:session'),
    toggleMouse: invoke('window:mouse'), toggleInput: invoke('window:input'),
    onStatus: subscribe('window:status-changed'), onClose: subscribe('window:close-requested'),
    onAction: subscribe('window:action'),
  },
  settings: {
    load: invoke('settings:load'), save: invoke('settings:save'),
    reset: invoke('settings:reset'), clear: invoke('settings:clear'),
  },
  model: {
    test: invoke('model:test'), start: invoke('model:start'), cancel: invoke('model:cancel'),
    onEvent: subscribe('model:event'),
  },
  voice: {
    start: invoke('voice:start'), stop: invoke('voice:stop'),
    push: (channel, bytes) => ipcRenderer.send('voice:pcm', channel, bytes),
    onEvent: subscribe('voice:event'),
  },
  capture: {
    sources: invoke('capture:sources'),
    select: invoke('capture:select'), take: invoke('capture:take'), release: invoke('capture:release'),
    startPlayback: invoke('capture:playback-start'),
    stopPlayback: invoke('capture:playback-stop'),
    image: invoke('capture:image'),
  },
  knowledge: { choose: invoke('knowledge:choose'), list: invoke('knowledge:list'), read: invoke('knowledge:read'), reveal: invoke('knowledge:reveal') },
  history: {
    list: invoke('history:list'), save: invoke('history:save'),
    delete: invoke('history:delete'), export: invoke('history:export'),
  },
  mobile: {
    status: invoke('mobile:status'), start: invoke('mobile:start'), stop: invoke('mobile:stop'),
    update: invoke('mobile:update'), onStatus: subscribe('mobile:status-changed'), onAction: subscribe('mobile:action'),
  },
});
